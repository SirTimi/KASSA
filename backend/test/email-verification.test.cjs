const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const smtp = require('../src/auth/smtp-email');
const { sendEmailCode, verifyEmailCode, requiresEmailVerification, ALLOW_UNVERIFIED_EMAIL } = require('../src/auth/email-verification');
const { AccessTokenGuard } = require('../src/auth/access-token.guard');
const keys = ['SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM','JWT_SECRET','KASSA_EMAIL_VERIFICATION_ENABLED'];
let old, original, sent;
beforeEach(() => {
  old = Object.fromEntries(keys.map(k => [k,process.env[k]]));
  Object.assign(process.env,{SMTP_HOST:'mail.example.com',SMTP_PORT:'465',SMTP_USER:'no-reply@example.com',SMTP_PASSWORD:'test-password',SMTP_FROM:'no-reply@example.com',JWT_SECRET:'a'.repeat(64),KASSA_EMAIL_VERIFICATION_ENABLED:'true'});
  original = smtp.sendSmtpEmail;
  sent = [];
  smtp.sendSmtpEmail = async (config,to,subject,text) => sent.push({to,subject,text});
});
afterEach(() => { smtp.sendSmtpEmail = original; for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
function fixture() {
  const user = {id:'u1',email:'owner@example.com',authVersion:0,emailVerificationRequired:true,emailVerifiedAt:null,emailCodeHash:null,emailCodeIssuedAt:null,emailCodeExpiresAt:null,emailCodeAttempts:0,emailCodeWindowAt:null,emailCodeSends:0};
  const eq = (a,b) => a instanceof Date && b instanceof Date ? +a===+b : a===b;
  const prisma = {user:{
    findUnique:async ({where})=>where.id===user.id ? {...user} : null,
    updateMany:async ({where,data})=>{
      if (!Object.entries(where).every(([k,v])=>v && typeof v==='object' && !(v instanceof Date) ? ('lt' in v ? user[k]<v.lt : 'gt' in v ? user[k]>v.gt : false) : eq(user[k],v))) return {count:0};
      for(const [k,v] of Object.entries(data)) user[k]=v && typeof v==='object' && 'increment' in v ? user[k]+v.increment : v;
      return {count:1};
    }
  }};
  return {user,prisma};
}
const code = () => sent.at(-1).text.match(/is: (\d{6})/)[1];
test('SMTP config rejects missing credentials and insecure port', () => {
  assert.equal(smtp.smtpConfig().port,465);
  process.env.SMTP_PORT='25'; assert.throws(()=>smtp.smtpConfig(),{status:503});
  process.env.SMTP_PORT='587'; delete process.env.SMTP_PASSWORD; assert.throws(()=>smtp.smtpConfig(),{status:503});
});
test('send stores keyed hash, limits resend, and correct code is consumed', async () => {
  const {user,prisma}=fixture();
  const result=await sendEmailCode(prisma,user.id);
  const otp=code();
  assert.equal(sent[0].to,user.email); assert.equal(user.emailCodeHash.length,64);
  assert.equal(JSON.stringify(result).includes(otp),false);
  await assert.rejects(sendEmailCode(prisma,user.id),{status:429});
  assert.deepEqual(await verifyEmailCode(prisma,user.id,otp),{verified:true});
  assert.ok(user.emailVerifiedAt); assert.equal(user.emailCodeHash,null);
  assert.equal(requiresEmailVerification(user),false);
});
test('five wrong attempts block the correct code until resend', async () => {
  const {user,prisma}=fixture(); await sendEmailCode(prisma,user.id);
  const otp=code(),wrong=otp==='000000'?'000001':'000000';
  for(let i=0;i<5;i++) await assert.rejects(verifyEmailCode(prisma,user.id,wrong),{status:400});
  assert.equal(user.emailCodeAttempts,5);
  await assert.rejects(verifyEmailCode(prisma,user.id,otp),{status:400});
});
test('expired and auth-version-changed codes cannot verify', async () => {
  const {user,prisma}=fixture(); await sendEmailCode(prisma,user.id);
  const otp=code(); user.authVersion++;
  await assert.rejects(verifyEmailCode(prisma,user.id,otp),{status:400});
  user.emailCodeExpiresAt=new Date(0);
  await assert.rejects(verifyEmailCode(prisma,user.id,otp),{status:400});
});
test('hourly send ceiling and failed SMTP preserve cooldown', async () => {
  const {user,prisma}=fixture(); user.emailCodeWindowAt=new Date(); user.emailCodeSends=5;
  await assert.rejects(sendEmailCode(prisma,user.id),{status:429});
  user.emailCodeWindowAt=new Date(0);
  smtp.sendSmtpEmail=async()=>{throw Error('SMTP timeout');};
  await assert.rejects(sendEmailCode(prisma,user.id),{status:503});
  await assert.rejects(sendEmailCode(prisma,user.id),{status:429});
});
test('backend guard blocks unverified accounts but allows auth and rollout compatibility', async () => {
  const {user,prisma}=fixture();
  const guard=new AccessTokenGuard({verifyAsync:async()=>({sub:user.id,scope:'access',ver:0})},prisma);
  class Business {} class Auth {}
  Reflect.defineMetadata(ALLOW_UNVERIFIED_EMAIL,true,Auth);
  const context=cls=>({getClass:()=>cls,switchToHttp:()=>({getRequest:()=>({headers:{authorization:'Bearer token'}})})});
  await assert.rejects(guard.canActivate(context(Business)),{status:403});
  assert.equal(await guard.canActivate(context(Auth)),true);
  user.emailVerificationRequired=false;
  assert.equal(await guard.canActivate(context(Business)),true);
  user.emailVerificationRequired=true; process.env.KASSA_EMAIL_VERIFICATION_ENABLED='false';
  assert.equal(await guard.canActivate(context(Business)),true);
});
