import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Cloud Run puts one Google proxy in front of this API, which appends the
  // caller's real IP to X-Forwarded-For. Trusting exactly that many proxies
  // makes req.ip the caller's address instead of the proxy's, so rate limits
  // apply per client. Set TRUST_PROXY_HOPS=2 if a load balancer is added in front.
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === 'production' ? 1 : 0));
  app.set('trust proxy', Number.isInteger(hops) && hops >= 0 ? hops : 0);
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Kassa API')
    .setDescription('Kassa merchant operations backend (foundation)')
    .setVersion('0.2.0')
    .addBearerAuth()
    .build();

  // The interactive API map is a development tool. In production it stays
  // closed unless KASSA_API_DOCS_ENABLED=true is set deliberately.
  if (process.env.NODE_ENV !== 'production' || process.env.KASSA_API_DOCS_ENABLED === 'true') {
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }
  await app.listen(
    Number(process.env.PORT ?? 3001),
    '0.0.0.0',
  );
}

void bootstrap();
