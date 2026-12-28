import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { fetch as expoFetch } from 'expo/fetch';
import { forgetPushToken, registeredPushToken } from './push';
import type { File } from 'expo-file-system';

export type KassaScope = {
  businessId: string;
  businessName: string;
  branchId: string;
  branchName: string;
  branchAddress?: string | null;
  myRole?: string;
  myPermissions?: string[];
  /** Highest discount (percent of subtotal) staff may give; the owner is not limited. */
  maxDiscountPercent?: number;
};
type Account = { id: string; email: string; fullName: string };
type LoginResponse = { user: Account; accessToken: string; refreshToken?: string };
type Business = {
  id: string;
  name: string;
  myPermissions: string[];
  myRole: string;
  maxDiscountPercent?: number;
  branches: { id: string; name: string; address?: string | null; isActive: boolean }[];
};
export type CheckoutSale = {
  id: string;
  reference: string;
  createdAt: string;
  status: string;
  total: string;
  subtotal: string;
  discount?: string;
  currency: string;
  branchId: string;
  cashier?: string;
  customer?: string;
  items: { id: string; productId: string; name: string; quantity: number; unitPrice: string; lineTotal: string }[];
  payments: { channel: string; status: string; confirmedAt: string | null; provider?: string | null }[];
  /** Set while an offline sale waits for the owner: why it was held. */
  review?: { heldAt: string | null; reasons: { code: string; message: string; productId?: string }[] } | null;
};
export type CatalogItem = {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category: string;
  price: string;
  stock: number;
  lowStockThreshold: number;
  imageVersion?: string | null;
};

function urlFor(path: string): string {
  // Public API address only. Never put the Paystack secret key in Expo environment variables.
  const address = (process.env.EXPO_PUBLIC_KASSA_API_URL || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\//.test(address) &&
      !/^http:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) {
    throw new Error('Set EXPO_PUBLIC_KASSA_API_URL to your backend URL (https://.../api/v1).');
  }
  return address.replace(/\/api\/v1$/, '') + '/api/v1/' + path.replace(/^\//, '');
}

class HttpError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

/**
 * The server will not release business data until this account confirms its
 * email with a 6-digit code. Carries the short-lived token needed to do that.
 */
export class EmailVerificationRequired extends Error {
  constructor(readonly accessToken: string) { super('Confirm your email address to continue.'); }
}
const needsEmailVerification = (error: unknown) =>
  error instanceof HttpError && error.status === 403 && error.code === 'EMAIL_VERIFICATION_REQUIRED';
/** HTTP status of a failed KASSA request, or null for network and other errors. */
export const requestStatus = (error: unknown): number | null => error instanceof HttpError ? error.status : null;

export function sendEmailCode(accessToken: string) {
  return http<{ verified: boolean; message?: string }>('auth/send-email-code', accessToken, {}, 'POST');
}
export function confirmEmailCode(accessToken: string, code: string) {
  return http<{ verified: boolean }>('auth/verify-email', accessToken, { code }, 'POST');
}

async function http<T>(path: string, token?: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', signal?: AbortSignal): Promise<T> {
  const response = await fetch(urlFor(path), {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    signal,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = result && typeof result === 'object' ? result as { message?: string | string[]; code?: unknown } : null;
    const message = Array.isArray(error?.message) ? error.message.join(', ') : error?.message;
    throw new HttpError(typeof message === 'string' ? message : 'Request failed (' + response.status + ').', response.status,
      typeof error?.code === 'string' ? error.code : undefined);
  }
  return result as T;
}

export type MerchantBranchDraft = { name: string; address?: string; phone?: string };
export type MerchantStaffDraft = { fullName: string; role: string; phone?: string };

export type MerchantRegistration = {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  businessName: string;
  businessType: string;
  branchName: string;
  registeredName?: string;
  staffCount?: number;
  branches?: MerchantBranchDraft[];
  staff?: MerchantStaffDraft[];
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
};

// Password recovery uses the same server and email delivery as the web app.
export async function requestPasswordReset(email: string): Promise<{ message: string }> {
  return http<{ message: string }>('auth/forgot-password', undefined, { email: email.trim().toLowerCase() }, 'POST');
}

// The server's existing registration and onboarding endpoints are authoritative.
// Do not send KASSA passwords to any third-party identity provider.
/**
 * Creates the owner's account. With email verification on, the server signs
 * nobody in yet: it emails a code and reports `pendingVerification`. Calling
 * this again with the same details is also how a new code is requested.
 */
export async function registerMerchantUser(details: MerchantRegistration): Promise<{ pendingVerification: boolean }> {
  const result = await http<{ pendingVerification?: boolean } | null>('auth/register', undefined, {
    fullName: details.fullName.trim(),
    email: details.email.trim().toLowerCase(),
    password: details.password,
    ...(details.phone?.trim() ? { phone: details.phone.trim() } : {}),
  });
  return { pendingVerification: result?.pendingVerification === true };
}

/** Finishes a pending sign-up with the emailed code and the password chosen at sign-up. */
export function confirmSignupCode(email: string, password: string, code: string) {
  return http<{ accessToken: string }>('auth/signup/verify', undefined,
    { email: email.trim().toLowerCase(), password, code }, 'POST');
}

// Can be retried after a network interruption without creating another account
// or another business for the same owner.
export async function onboardMerchantBusiness(details: MerchantRegistration): Promise<void> {
  const signedIn = await http<LoginResponse>('auth/login', undefined, {
    email: details.email.trim().toLowerCase(), password: details.password, rememberMe: false,
  });
  let existing: Business[];
  try { existing = await http<Business[]>('businesses/mine', signedIn.accessToken); }
  catch (error) {
    if (needsEmailVerification(error)) throw new EmailVerificationRequired(signedIn.accessToken);
    throw error;
  }
  if (existing.length > 0) return;
  await http('businesses/onboarding', signedIn.accessToken, {
    businessName: details.businessName.trim(),
    businessType: details.businessType.trim(),
    ...(details.registeredName?.trim() ? { registeredName: details.registeredName.trim() } : {}),
    ...(details.staffCount !== undefined ? { staffCount: details.staffCount } : {}),
    branches: details.branches?.length ? details.branches.map(branch => ({
      name: branch.name.trim(),
      ...(branch.address?.trim() ? { address: branch.address.trim() } : {}),
      ...(branch.phone?.trim() ? { phone: branch.phone.trim() } : {}),
    })) : [{ name: details.branchName.trim() || 'Main Branch' }],
    ...(details.bankAccountNumber ? {
      settlementBank: details.bankName?.trim(),
      accountNumber: details.bankAccountNumber,
      accountName: details.bankAccountName?.trim(),
    } : {}),
    staff: (details.staff ?? []).filter(member => member.fullName.trim()).map(member => ({
      fullName: member.fullName.trim(),
      role: member.role,
      ...(member.phone?.trim() ? { phone: member.phone.trim() } : {}),
    })),
  });
}

const SESSION_KEY = 'kassa.remembered-session.v1';
export const supportsRememberedLogin = Platform.OS === 'android' || Platform.OS === 'ios';
type RememberedSession = { refreshToken: string; businessId?: string; branchId?: string };
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
async function loadRememberedSession(): Promise<RememberedSession | null> {
  if (!supportsRememberedLogin) return null;
  const raw = await SecureStore.getItemAsync(SESSION_KEY, storageOptions);
  if (!raw) return null;
  let saved: RememberedSession;
  try { saved = JSON.parse(raw) as RememberedSession; }
  catch { await SecureStore.deleteItemAsync(SESSION_KEY, storageOptions); return null; }
  if (!saved || typeof saved.refreshToken !== 'string' || !saved.refreshToken) {
    await SecureStore.deleteItemAsync(SESSION_KEY, storageOptions);
    return null;
  }
  return saved;
}
async function writeRememberedSession(saved: RememberedSession | null) {
  if (!supportsRememberedLogin) return;
  if (saved) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(saved), storageOptions);
  else await SecureStore.deleteItemAsync(SESSION_KEY, storageOptions);
}

async function getPermittedScopes(token: string, signal?: AbortSignal): Promise<KassaScope[]> {
  const businesses = await http<Business[]>('businesses/mine', token, undefined, 'GET', signal);
  return businesses
      .filter(b => b.myRole === 'Owner' || b.myPermissions.includes('*') ||
        b.myPermissions.some(permission => [
          'View dashboard', 'Manage sales', 'Apply discounts', 'Refund sales', 'View transactions', 'Manage sales & transactions',
          'Manage customers', 'Manage products & inventory', 'View reports & analytics',
          'Manage staff & branches', 'Manage business settings', 'View financial overview',
        ].includes(permission)))
      .flatMap(b => b.branches.filter(branch => branch.isActive).map(branch => ({
        businessId: b.id, businessName: b.name, branchId: branch.id, branchName: branch.name,
        branchAddress: branch.address ?? null, myRole: b.myRole, myPermissions: b.myPermissions,
        maxDiscountPercent: b.maxDiscountPercent,
      })));
}
function chooseScope(scopes: KassaScope[], saved: RememberedSession | null): KassaScope | null {
  return scopes.find(item => item.businessId === saved?.businessId && item.branchId === saved?.branchId)
    ?? (scopes.length === 1 ? scopes[0] : null);
}

type Session = {
  restoring: boolean;
  restoreError: string;
  restoreSession(): Promise<KassaScope | null>;
  user: Account | null;
  scope: KassaScope | null;
  scopes: KassaScope[];
  signIn(email: string, password: string, rememberMe?: boolean): Promise<KassaScope[]>;
  selectScope(scope: KassaScope): void;
  signOut(): Promise<void>;
  request<T>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'): Promise<T>;
  /** Saves the signed-in person's own name and phone number, and returns the saved details. */
  updateProfile(input: { fullName?: string; phone?: string }): Promise<{ fullName: string; phone: string | null }>;
  uploadReceipt(path: string, file: File): Promise<void>;
  /** What an image component needs to show a product's photo, or null when it has none. */
  productPhoto(product: { id: string; imageVersion?: string | null }): { uri: string; headers: Record<string, string>; cacheKey: string } | null;
  downloadReceipt(path: string): Promise<Uint8Array>;
};
const SessionContext = createContext<Session | null>(null);

export function KassaSessionProvider({ children }: { children: React.ReactNode }) {
  // Only the opaque refresh token and selected branch IDs are persisted, never passwords or access tokens.
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [user, setUser] = useState<Account | null>(null);
  const [scopes, setScopes] = useState<KassaScope[]>([]);
  const [scope, setScope] = useState<KassaScope | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState('');
  const generation = useRef(0);
  const currentRefresh = useRef<string | null>(null);
  // The server replaces the refresh token each time it is used. `currentRefresh`
  // stays as this session's identity for the checks below; `latestRefresh` is
  // the newest replacement, which is what is actually sent and stored.
  const latestRefresh = useRef<string | null>(null);
  const remembered = useRef<RememberedSession | null>(null);
  const storageQueue = useRef<Promise<void>>(Promise.resolve());
  const refreshInFlight = useRef<{ token: string; promise: Promise<string> } | null>(null);

  // Serialize writes so a branch change cannot re-create a token after logout.
  const persist = useCallback((saved: RememberedSession | null) => {
    remembered.current = saved;
    const operation = storageQueue.current.catch(() => undefined).then(() => writeRememberedSession(saved));
    storageQueue.current = operation;
    return operation;
  }, []);

  const clearMemory = useCallback(() => {
    generation.current += 1;
    currentRefresh.current = null;
    latestRefresh.current = null;
    refreshInFlight.current = null;
    setAccessToken(null); setRefreshToken(null); setUser(null); setScopes([]); setScope(null);
  }, []);

  const restoreSession = useCallback(async (): Promise<KassaScope | null> => {
    const attempt = ++generation.current;
    setRestoring(true);
    setRestoreError('');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const saved = await loadRememberedSession();
      if (generation.current !== attempt || !saved) return null;
      remembered.current = saved;
      const refreshed = await http<LoginResponse>('auth/refresh', undefined,
        { refreshToken: saved.refreshToken }, 'POST', controller.signal);
      const permitted = await getPermittedScopes(refreshed.accessToken, controller.signal);
      if (generation.current !== attempt) return null;
      if (!permitted.length) {
        await persist(null);
        setRestoreError('No active branch is assigned to this account. Contact your business owner.');
        return null;
      }
      const selected = chooseScope(permitted, saved);
      currentRefresh.current = saved.refreshToken;
      latestRefresh.current = refreshed.refreshToken ?? saved.refreshToken;
      if (refreshed.refreshToken && refreshed.refreshToken !== saved.refreshToken) {
        // Keep the replacement so the next app start presents the newest token.
        void persist({ ...saved, refreshToken: refreshed.refreshToken }).catch(() => undefined);
      }
      setAccessToken(refreshed.accessToken);
      setRefreshToken(saved.refreshToken);
      setUser(refreshed.user); setScopes(permitted); setScope(selected);
      return selected;
    } catch (error) {
      if (generation.current !== attempt) return null;
      if (error instanceof HttpError && error.status === 401) {
        try { await persist(null); } catch {
          setRestoreError('Could not clear the expired saved session. Sign in again.');
        }
      } else if (needsEmailVerification(error)) {
        setRestoreError('Confirm your email to continue. Sign in and enter the code we send you.');
      } else {
        // Temporary connectivity errors must not erase a valid remembered session.
        setRestoreError('Could not restore your session. Connect to the internet and retry, or sign in again.');
      }
      return null;
    } finally {
      clearTimeout(timer);
      if (generation.current === attempt) setRestoring(false);
    }
  }, [persist]);

  useEffect(() => {
    void Promise.resolve().then(restoreSession);
    return () => { generation.current += 1; };
  }, [restoreSession]);

  const signIn = useCallback(async (email: string, password: string, rememberMe = true) => {
    const attempt = ++generation.current;
    // Keep refresh capability while this app process is open; the checkbox controls device persistence.
    const login = await http<LoginResponse>('auth/login', undefined, {
      email: email.trim().toLowerCase(), password, rememberMe: true,
    });
    let permitted: KassaScope[];
    try { permitted = await getPermittedScopes(login.accessToken); }
    catch (error) {
      // The sign-in screen shows the code entry, then signs in again.
      if (needsEmailVerification(error)) throw new EmailVerificationRequired(login.accessToken);
      throw error;
    }
    if (!permitted.length) throw new Error('No active branch with sales access is assigned to this account.');
    if (generation.current !== attempt) throw new Error('Sign-in was interrupted. Try again.');
    const selected = chooseScope(permitted, null);
    const saved = rememberMe && supportsRememberedLogin && login.refreshToken
      ? { refreshToken: login.refreshToken, businessId: selected?.businessId, branchId: selected?.branchId }
      : null;
    try { await persist(saved); }
    catch {
      // Never silently claim that a login was remembered when device storage failed.
      throw new Error('Unable to update secure login storage. Please try again.');
    }
    if (generation.current !== attempt) throw new Error('Sign-in was interrupted. Try again.');
    currentRefresh.current = login.refreshToken ?? null;
    latestRefresh.current = login.refreshToken ?? null;
    setAccessToken(login.accessToken);
    setRefreshToken(login.refreshToken ?? null);
    setUser(login.user); setScopes(permitted); setScope(selected);
    setRestoreError(''); setRestoring(false);
    return permitted;
  }, [persist]);

  const selectScope = useCallback((choice: KassaScope) => {
    const allowed = scopes.find(item => item.businessId === choice.businessId && item.branchId === choice.branchId);
    if (!allowed) throw new Error('This branch is not available to your account.');
    setScope(allowed);
    if (remembered.current) {
      void persist({ ...remembered.current, businessId: allowed.businessId, branchId: allowed.branchId })
        .catch(() => Alert.alert('Branch preference', 'This branch could not be remembered on your device.'));
    }
  }, [scopes, persist]);

  const signOut = useCallback(async () => {
    const token = latestRefresh.current ?? currentRefresh.current ?? remembered.current?.refreshToken;
    // Stop push notifications to this phone before the sign-in is thrown away.
    const pushToken = registeredPushToken();
    if (pushToken && accessToken) {
      void http('notifications/devices', accessToken, { token: pushToken }, 'DELETE').catch(() => undefined);
      forgetPushToken();
    }
    clearMemory();
    setRestoreError('');
    const cleared = persist(null).then(() => true, () => false);
    const revoked = token
      ? http('auth/logout', undefined, { refreshToken: token }).then(() => true, () => false)
      : Promise.resolve(false);
    const [localCleared, serverRevoked] = await Promise.all([cleared, revoked]);
    if (!localCleared && !serverRevoked) {
      Alert.alert('Sign-out warning', 'Secure storage could not be cleared and the session could not be revoked. Reconnect and sign out again before sharing this device.');
    }
  }, [clearMemory, persist, accessToken]);

  const refreshAccess = useCallback(async (token: string): Promise<string> => {
    if (currentRefresh.current !== token) throw new Error('Your session changed. Sign in again.');
    if (refreshInFlight.current?.token === token) return refreshInFlight.current.promise;
    const attempt = generation.current;
    const promise = (async () => {
      try {
        const refreshed = await http<LoginResponse>('auth/refresh', undefined,
          { refreshToken: latestRefresh.current ?? token });
        if (generation.current !== attempt || currentRefresh.current !== token)
          throw new Error('Your session changed. Sign in again.');
        if (refreshed.refreshToken && refreshed.refreshToken !== latestRefresh.current) {
          latestRefresh.current = refreshed.refreshToken;
          if (remembered.current) {
            void persist({ ...remembered.current, refreshToken: refreshed.refreshToken }).catch(() => undefined);
          }
        }
        setAccessToken(refreshed.accessToken);
        return refreshed.accessToken;
      } catch (error) {
        if (generation.current === attempt && currentRefresh.current === token &&
            error instanceof HttpError && error.status === 401) {
          await signOut();
          router.replace('/login');
          throw new Error('Your session expired. Sign in again.');
        }
        throw error;
      } finally {
        if (refreshInFlight.current?.token === token) refreshInFlight.current = null;
      }
    })();
    refreshInFlight.current = { token, promise };
    return promise;
  }, [signOut, persist]);

  const request = useCallback(async <T,>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'): Promise<T> => {
    if (!accessToken || (refreshToken && currentRefresh.current !== refreshToken))
      throw new Error('Sign in to make a sale.');
    try {
      return await http<T>(path, accessToken, body, method);
    } catch (error) {
      if (needsEmailVerification(error)) {
        // Verification was switched on while this account was signed in. The
        // code is entered on the sign-in screen, so return there.
        await signOut();
        setRestoreError('Confirm your email to continue. Sign in and enter the code we send you.');
        router.replace('/login');
        throw new Error('Confirm your email to continue.');
      }
      if (!refreshToken || !(error instanceof HttpError) || error.status !== 401) throw error;
      const renewed = await refreshAccess(refreshToken);
      return http<T>(path, renewed, body, method);
    }
  }, [accessToken, refreshToken, refreshAccess, signOut]);

  // Keep expense receipts on the same authenticated backend as merchant data.
  // The Expo fetch implementation handles the File as a multipart Blob.
  const authorizedFileFetch = useCallback(async (
    path: string, makeOptions: (token: string) => RequestInit,
  ) => {
    if (!accessToken || (refreshToken && currentRefresh.current !== refreshToken)) throw new Error('Sign in again to continue.');
    const send = (token: string) => expoFetch(urlFor(path), makeOptions(token));
    let response = await send(accessToken);
    if (response.status === 401 && refreshToken) {
      const renewed = await refreshAccess(refreshToken);
      response = await send(renewed);
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => null) as { message?: string | string[] } | null;
      throw new Error(Array.isArray(detail?.message) ? detail.message.join(', ')
        : detail?.message || 'The file request failed (' + response.status + ').');
    }
    return response;
  }, [accessToken, refreshToken, refreshAccess]);

  const uploadReceipt = useCallback(async (path: string, file: File): Promise<void> => {
    const body = new FormData();
    body.append('file', file);
    await authorizedFileFetch(path, token => ({
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      body,
    }));
  }, [authorizedFileFetch]);

  const businessIdForPhotos = scope?.businessId;
  const productPhoto = useCallback((product: { id: string; imageVersion?: string | null }) => {
    if (!accessToken || !businessIdForPhotos || !product.imageVersion) return null;
    let uri: string;
    try {
      uri = urlFor('inventory/products/' + encodeURIComponent(product.id) + '/image?businessId=' +
        encodeURIComponent(businessIdForPhotos) + '&v=' + encodeURIComponent(product.imageVersion));
    } catch { return null; }
    // The photo is private to the business, so the request carries the sign-in.
    // The cache key leaves the sign-in out, so a renewed sign-in does not re-download every photo.
    return { uri, headers: { Authorization: 'Bearer ' + accessToken }, cacheKey: product.id + ':' + product.imageVersion };
  }, [accessToken, businessIdForPhotos]);

  const downloadReceipt = useCallback(async (path: string): Promise<Uint8Array> => {
    const response = await authorizedFileFetch(path, token => ({
      method: 'GET', headers: { Authorization: 'Bearer ' + token },
    }));
    return response.bytes();
  }, [authorizedFileFetch]);

  const updateProfile = useCallback(async (input: { fullName?: string; phone?: string }) => {
    const saved = await request<{ fullName: string; phone: string | null }>('auth/me', input, 'PATCH');
    // Keep the name shown around the app in step with what was saved.
    setUser(current => current ? { ...current, fullName: saved.fullName } : current);
    return saved;
  }, [request]);

  const value = useMemo(() => ({ user, scope, scopes, restoring, restoreError, restoreSession, signIn, selectScope, signOut, request, updateProfile, uploadReceipt, productPhoto, downloadReceipt }), [user, scope, scopes, restoring, restoreError, restoreSession, signIn, selectScope, signOut, request, updateProfile, uploadReceipt, productPhoto, downloadReceipt]);
  return (
    <SessionContext.Provider value={value}>
      {children}
    </SessionContext.Provider>
  );
}

export function useKassaSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('KassaSessionProvider is missing');
  return session;
}
