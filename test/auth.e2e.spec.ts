import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import cookieParser from 'cookie-parser';
import { createHash } from 'crypto';
import { NextFunction, Request } from 'express';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { Repository } from 'typeorm';
import { onTestFinished } from 'vitest';

import { AuthModule } from '@/auth/auth.module.js';
import { CallVerification } from '@/auth/entities/call-verification.entity.js';
import { VerificationStatus } from '@/auth/types/verificationStatus.js';
import { SessionService } from '@/sessions/session.service.js';
import { User } from '@/users/entities/user.entity.js';

import { TestDB } from './config/typeorm-test.config.js';

const apiKey = vi.hoisted(() => {
  vi.stubEnv('SMSRU_API_KEY', 'reverse-call-test-key');
  return process.env.SMSRU_API_KEY!;
});

describe('Auth e2e test', () => {
  let app: INestApplication<App>;

  const mockedNumber = '+79999999993';

  let applications: Repository<CallVerification>;
  let repositoryUser: Repository<User>;
  let serviceSession: SessionService;

  const fakeFetch = vi.fn();

  const checkId = 'auth-e2e-check';
  const callPhone = '+79999999994';
  const callPhoneHtml = '+7 (999) 999-99-94';

  beforeEach(() => {
    fakeFetch.mockReset();
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'OK',
          status_code: 100,
          check_id: checkId,
          call_phone: callPhone,
          call_phone_html: callPhoneHtml,
        }),
    });
    vi.stubGlobal('fetch', fakeFetch);
  });

  beforeAll(async () => {
    const refModule = await Test.createTestingModule({
      imports: [TestDB, AuthModule],
    }).compile();

    app = refModule.createNestApplication();

    applications = refModule.get(getRepositoryToken(CallVerification));

    repositoryUser = refModule.get(getRepositoryToken(User));
    serviceSession = refModule.get(SessionService);

    app.use((req: Request, _, next: NextFunction) => {
      req.context = {};
      next();
    });
    app.use(cookieParser());

    await app.init();
  });

  function getTokenCookie(response: request.Response) {
    const cookies = response.headers['set-cookie'] as unknown as string[];
    const cookie = cookies.find((value) => value.startsWith('token='));
    expect(cookie).toMatch(/^token=[^;]+;/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    return cookie!.split(';')[0];
  }

  function hashToken(cookie: string) {
    const token = decodeURIComponent(cookie.slice('token='.length));
    return createHash('sha256').update(token).digest('hex');
  }

  async function startCall() {
    onTestFinished(async () => {
      await applications.delete({ check_id: checkId });
    });
    return request(app.getHttpServer())
      .post('/auth/reverse-call')
      .send({ phoneNumber: mockedNumber })
      .expect(201);
  }

  it('POST /auth/reverse-call creates a pending application and sets a temporary cookie', async () => {
    const response = await startCall();
    const cookie = getTokenCookie(response);
    const application = await applications.findOneByOrFail({
      check_id: checkId,
    });
    expect(application).toMatchObject({
      phoneNumber: mockedNumber,
      temporaryTokenHash: hashToken(cookie),
      status: VerificationStatus.Pending,
    });
    expect(response.body).toEqual({
      success: true,
      data: {
        callPhone,
        callPhoneHtml,
        expiresAt: application.expiresAt.toISOString(),
      },
    });
  });

  it('GET /auth/check rejects a missing cookie', async () => {
    await request(app.getHttpServer()).get('/auth/check').expect(404);
  });

  it('GET /auth/check keeps the application pending until confirmation', async () => {
    const cookie = getTokenCookie(await startCall());
    await request(app.getHttpServer())
      .get('/auth/check')
      .set('Cookie', cookie)
      .expect(200, {
        success: true,
        data: { status: VerificationStatus.Pending },
      });
    expect(await applications.findOneBy({ check_id: checkId })).toMatchObject({
      status: VerificationStatus.Pending,
    });
  });

  it('exchanges the temporary cookie for a session exactly once after the SMS.ru webhook', async () => {
    const temporaryCookie = getTokenCookie(await startCall());
    const server = app.getHttpServer();
    const data = ['callcheck_status\n' + checkId + '\n401'];
    const hash = createHash('sha256')
      .update(apiKey + data.join(''))
      .digest('hex');
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({ status: 'OK', status_code: 100, check_status: 401 }),
    });

    await request(server)
      .post('/auth/webhooks/smsru')
      .send({ data, hash })
      .expect(200, '100');

    await request(server)
      .get('/auth/check')
      .set('Cookie', 'token=unrelated')
      .expect(404);

    const response = await request(server)
      .get('/auth/check')
      .set('Cookie', temporaryCookie)
      .expect(200);

    const sessionCookie = getTokenCookie(response);
    expect(sessionCookie).not.toBe(temporaryCookie);
    const user = await repositoryUser.findOneByOrFail({
      phoneNumber: mockedNumber,
    });
    expect(response.body).toEqual({
      success: true,
      data: {
        status: VerificationStatus.Verified,
        expiresAt: expect.any(String),
        user: { id: user.id },
      },
    });
    await expect(
      serviceSession.checkSession(hashToken(sessionCookie)),
    ).resolves.toMatchObject({
      userId: user.id,
    });
    expect(await applications.existsBy({ check_id: checkId })).toBe(false);
    await request(server)
      .get('/auth/check')
      .set('Cookie', temporaryCookie)
      .expect(404);
  });

  it('POST /auth/logout should return 204, clear cookie and delete active session', async () => {
    const user = await repositoryUser.save({
      phoneNumber: mockedNumber,
    });
    const session = await serviceSession.createSession(user.id);

    const tokenHash = createHash('sha256').update(session.token).digest('hex');

    const response = await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Cookie', `token=${encodeURIComponent(session.token)}`)
      .expect(204);

    const cookies = response.headers['set-cookie'] as unknown as string[];
    const tokenCookie = cookies.find((el) => el.startsWith('token='));
    expect(tokenCookie).toBeDefined();
    expect(tokenCookie).toMatch(/^token=;/);
    const promise = serviceSession.checkSession(tokenHash);
    await expect(promise).rejects.toThrow(new UnauthorizedException());
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await repositoryUser.delete({ phoneNumber: mockedNumber });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) {
      await app.close();
    }
  });
});
