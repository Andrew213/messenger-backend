import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { DataSource, DeepPartial, Repository } from 'typeorm';

import { SubmitCallResponseDto } from '@/auth/dto/submit-call.dto.js';
import {
  SubmitCodeDto,
  SubmitCodeResponseDto,
} from '@/auth/dto/submit-code.dto.js';
import { PhoneVerification } from '@/auth/entities/phone-verification.entity.js';
import {
  AUTH_ERROR_DEFINITIONS,
  AuthErrorCode,
} from '@/auth/errors/auth.errors.js';
import { SmsruCallResponse } from '@/auth/types/smsru-call-response.type.js';
import { AppException } from '@/common/exceptions/app.exceptions.js';
import {
  ERROR_DEFINITIONS,
  ErrorCode,
} from '@/common/exceptions/error-codes.js';
import appConfig from '@/config/app.config.js';
import { SessionService } from '@/sessions/session.service.js';
import { AppSuccessResponse } from '@/types/app-response.types.js';
import { UsersService } from '@/users/users.service.js';

const { smsru } = appConfig();

@Injectable()
export class AuthService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(PhoneVerification)
    private readonly PhoneVerificationRepository: Repository<PhoneVerification>,
    private readonly userService: UsersService,
    private readonly sessionService: SessionService,
  ) {}

  async sendSmsCode(
    phoneNumber: string,
  ): Promise<AppSuccessResponse<SubmitCallResponseDto>> {
    const phone = phoneNumber.replace(/^\+/, '');

    const code = randomInt(0, 10000).toString().padStart(4, '0');

    const response = await fetch('https://sms.ru/sms/send', {
      method: 'POST',
      body: new URLSearchParams({
        api_id: smsru.apikey ?? '',
        to: phone,
        msg: `Ваш код для входа: ${code}`,
        json: '1',
        ttl: '2',
      }),
    });

    if (!response.ok) {
      throw new ServiceUnavailableException();
    }

    const result = (await response.json()) as {
      status: string;
      sms: Record<string, { status: string }>;
    };

    console.dir(result, { depth: null });

    if (result.status !== 'OK' || result.sms?.[phone]?.status !== 'OK') {
      throw new ServiceUnavailableException();
    }

    const otpHash = createHmac('sha256', smsru.otpSecret)
      .update(`${phoneNumber}:${code}`)
      .digest('hex');

    const expiresAt = new Date(Date.now() + 2 * 30 * 1000);

    const newValues: DeepPartial<PhoneVerification> = {
      phoneNumber,
      failedAttempts: 0,
      blockedUntil: null,
      otpHash,
      resendAvailableAt: expiresAt,
      expiresAt,
      consumedAt: null,
    };

    await this.PhoneVerificationRepository.upsert(newValues, ['phoneNumber']);

    return {
      success: true,
      data: {
        blockedUntil: null,
        expiresAt,
        failedAttempts: 0,
        resendAvailableAt: expiresAt,
      },
    };
  }
  async sendCall(
    phoneNumber: string,
    ip: string,
  ): Promise<AppSuccessResponse<SubmitCallResponseDto>> {
    const numberExist = await this.PhoneVerificationRepository.findOne({
      where: { phoneNumber },
      select: {
        failedAttempts: true,
        resendAvailableAt: true,
        blockedUntil: true,
        expiresAt: true,
      },
    });

    if (numberExist) {
      const now = Date.now();
      if (
        numberExist.blockedUntil &&
        numberExist.blockedUntil.getTime() > now
      ) {
        const code = AuthErrorCode.OtpAttemptsExceeded;
        const definition = AUTH_ERROR_DEFINITIONS[code];
        throw new AppException(code, definition);
      }

      if (
        numberExist.resendAvailableAt &&
        numberExist.resendAvailableAt.getTime() > now
      ) {
        const code = AuthErrorCode.OtpResendTooSoon;
        const definition = AUTH_ERROR_DEFINITIONS[code];
        throw new AppException(code, definition);
      }
    }

    let responseParsed: SmsruCallResponse;
    try {
      const response = await fetch(
        `https://sms.ru/code/call?phone=${phoneNumber}&api_id=${smsru.apikey}&ip=${ip}`,
      );

      if (!response.ok) {
        throw new Error(`SMS.ru HTTP ${response.status}`);
      }

      responseParsed = await response.json();
    } catch (_) {
      const code = ErrorCode.ServiceUnavailable;
      const status = ERROR_DEFINITIONS[code];
      throw new AppException(code, status);
    }

    if (responseParsed.status === 'OK' && responseParsed.code) {
      const otpHash = createHmac('sha256', smsru.otpSecret)
        .update(`${phoneNumber}:${responseParsed.code}`)
        .digest('hex');

      const expiresAt = new Date(Date.now() + 2 * 60 * 1000);

      const newValues: DeepPartial<PhoneVerification> = {
        phoneNumber,
        failedAttempts: 0,
        blockedUntil: null,
        otpHash,
        resendAvailableAt: expiresAt,
        expiresAt,
        consumedAt: null,
      };

      await this.PhoneVerificationRepository.upsert(newValues, ['phoneNumber']);

      return {
        success: true,
        data: {
          blockedUntil: null,
          expiresAt,
          failedAttempts: 0,
          resendAvailableAt: expiresAt,
        },
      };
    }

    const code = ErrorCode.ServiceUnavailable;
    const status = ERROR_DEFINITIONS[code];
    throw new AppException(code, status);
  }

  async sendCode(
    dto: SubmitCodeDto,
  ): Promise<AppSuccessResponse<SubmitCodeResponseDto>> {
    const { code, phoneNumber } = dto;

    const transaction = await this.dataSource.transaction(async (manager) => {
      const numberExist = await manager.findOne(PhoneVerification, {
        where: { phoneNumber },
        lock: { mode: 'pessimistic_write' },
        select: {
          id: true,
          otpHash: true,
          failedAttempts: true,
          resendAvailableAt: true,
          expiresAt: true,
          consumedAt: true,
          blockedUntil: true,
        },
      });

      const receiveHmac = createHmac('sha256', smsru.otpSecret)
        .update(`${phoneNumber}:${code}`)
        .digest('hex');

      if (numberExist) {
        const now = Date.now();
        const currentFailAttemps = numberExist.failedAttempts;

        if (numberExist.consumedAt !== null) {
          throw new AppException(
            AuthErrorCode.OtpExecuted,
            AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpExecuted],
          );
        }

        if (
          numberExist.blockedUntil &&
          numberExist.blockedUntil?.getTime() > now
        ) {
          throw new AppException(
            AuthErrorCode.OtpBlockUntill,
            AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpBlockUntill],
            { blockedUntil: numberExist.blockedUntil.getTime() },
          );
        }

        if (numberExist.expiresAt.getTime() <= now) {
          throw new AppException(
            AuthErrorCode.OtpExpired,
            AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpExpired],
          );
        }

        if (currentFailAttemps >= 3) {
          throw new AppException(
            AuthErrorCode.OtpMaxFailedAttempt,
            AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpMaxFailedAttempt],
          );
        }

        const expectedBuffer = Buffer.from(numberExist.otpHash, 'hex');
        const receivedBuffer = Buffer.from(receiveHmac, 'hex');

        if (
          // OTP CHECKING
          expectedBuffer.length !== receivedBuffer.length ||
          !timingSafeEqual(expectedBuffer, receivedBuffer)
        ) {
          const nextAttemp = currentFailAttemps + 1;
          if (nextAttemp >= 3) {
            await manager.update(
              PhoneVerification,
              { phoneNumber },
              {
                failedAttempts: nextAttemp,
                blockedUntil: new Date(now + 60 * 1000),
              },
            );
            return {
              error: new AppException(
                AuthErrorCode.OtpMaxFailedAttempt,
                AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpMaxFailedAttempt],
              ),
            };
          }
          await manager.update(
            PhoneVerification,
            { phoneNumber },
            { failedAttempts: nextAttemp },
          );
          return {
            error: new AppException(
              AuthErrorCode.OtpInvalid,
              AUTH_ERROR_DEFINITIONS[AuthErrorCode.OtpInvalid],
            ),
          };
        } else {
          let userId: string;
          const user = await this.userService.findByPhoneNumer(
            phoneNumber,
            manager,
          );
          if (user) {
            userId = user;
          } else {
            const newUser = await this.userService.createUser(
              phoneNumber,
              manager,
            );
            userId = newUser;
          }
          const newSession = await this.sessionService.createSession(
            userId,
            manager,
          );

          await manager.update(PhoneVerification, numberExist.id, {
            consumedAt: new Date(),
          });

          return {
            success: true as const,
            data: {
              expiresAt: newSession.expiresAt,
              token: newSession.token,
              user: {
                id: userId,
              },
            },
          };
        }
      }
      throw new AppException(
        AuthErrorCode.PhoneNotFound,
        AUTH_ERROR_DEFINITIONS[AuthErrorCode.PhoneNotFound],
      );
    });

    if (transaction.error) {
      throw transaction.error;
    }
    return transaction;
  }

  async logout(sessionId: string) {
    return await this.sessionService.clearSession(sessionId);
  }
}
