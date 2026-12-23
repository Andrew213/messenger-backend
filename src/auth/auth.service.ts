import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, createHmac } from 'crypto';
import { DataSource, DeepPartial, Repository } from 'typeorm';

import { SubmitCallResponseDto } from '@/auth/dto/submit-call.dto.js';
import { CallVerification } from '@/auth/entities/call-verification.entity.js';
import { PhoneVerification } from '@/auth/entities/phone-verification.entity.js';
import {
  AUTH_ERROR_DEFINITIONS,
  AuthErrorCode,
} from '@/auth/errors/auth.errors.js';
import { SmsruCallResponse } from '@/auth/types/smsru-call-response.type.js';
import { VerificationStatus } from '@/auth/types/verificationStatus.js';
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

  async sendCall(
    phoneNumber: string,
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
        `https://sms.ru/code/call?phone=${phoneNumber}&api_id=${smsru.apikey}`,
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

  verifyAndCreateSession(tmpToken: string) {
    const temporaryTokenHash = createHash('sha256')
      .update(tmpToken)
      .digest('hex');

    return this.dataSource.transaction(async (manager) => {
      const application = await manager.findOne(CallVerification, {
        where: { temporaryTokenHash },
        lock: { mode: 'pessimistic_write' },
      });
      if (!application) {
        throw new AppException(
          AuthErrorCode.ApplicationNotFound,
          AUTH_ERROR_DEFINITIONS[AuthErrorCode.ApplicationNotFound],
        );
      }

      const active = application.expiresAt.getTime() > Date.now();
      if (!active || application.status !== VerificationStatus.Verified) {
        const pending =
          active && application.status === VerificationStatus.Pending;
        return {
          success: true as const,
          data: {
            status: pending
              ? VerificationStatus.Pending
              : VerificationStatus.Expired,
          },
        };
      }

      await manager.delete(CallVerification, application.id);

      const { phoneNumber } = application;

      let userId: string;
      const user = await this.userService.findByPhoneNumer(
        phoneNumber,
        manager,
      );
      if (user) {
        userId = user;
      } else {
        const newUser = await this.userService.createUser(phoneNumber, manager);
        userId = newUser;
      }
      const newSession = await this.sessionService.createSession(
        userId,
        manager,
      );

      return {
        success: true as const,
        data: {
          status: VerificationStatus.Verified,
          expiresAt: newSession.expiresAt,
          token: newSession.token,
          user: {
            id: userId,
          },
        },
      };
    });
  }

  async logout(sessionId: string) {
    return await this.sessionService.clearSession(sessionId);
  }
}
