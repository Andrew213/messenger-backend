import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { AuthModule } from '@/auth/auth.module.js';
import { PhoneVerification } from '@/auth/entities/phone-verification.entity.js';
import { SessionModule } from '@/sessions/session.module.js';
import { UsersModule } from '@/users/users.module.js';

import { TestDB } from '../../test/config/typeorm-test.config.js';

describe('authService testing', () => {
  let moduleRef: TestingModule;
  let repositoryPhoneVerification: Repository<PhoneVerification>;
  // let repositoryUser: Repository<User>;
  // let repositorySession: Repository<Session>;
  const fakeFetch = vi.fn();

  const mockedNumber = '+79999999993';

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [TestDB, AuthModule, UsersModule, SessionModule],
    }).compile();

    // service = moduleRef.get<AuthService>(AuthService);

    repositoryPhoneVerification = moduleRef.get(
      getRepositoryToken(PhoneVerification),
    );

    // repositoryUser = moduleRef.get(getRepositoryToken(User));

    // repositorySession = moduleRef.get(getRepositoryToken(Session));
  });

  beforeEach(async () => {
    fakeFetch.mockReset();
    await repositoryPhoneVerification.delete({ phoneNumber: mockedNumber });

    fakeFetch.mockResolvedValue({
      json: () =>
        Promise.resolve({
          status: 'OK',
        }),
      ok: true,
    });

    vi.stubGlobal('fetch', fakeFetch);
  });

  describe('sendCall()', () => {});

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    await repositoryPhoneVerification.delete({ phoneNumber: mockedNumber });
  });

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
  });
});
