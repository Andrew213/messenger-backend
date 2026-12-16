import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { DeepPartial, Raw, Repository } from 'typeorm';

import { SmsRuWebhookDto } from '@/auth/dto/sms-ru-webhook.dto.js';
import { SubmitReverseCallResponseDto } from '@/auth/dto/submit-reverse-call.dto.js';
import { CallVerification } from '@/auth/entities/call-verification.entity.js';
import {
  SMS_RU_ERROR_DEFINITION,
  SmsRuErrorCode,
} from '@/auth/errors/sms-ru.errors.js';
import { SmsruReverseCallAddResponse } from '@/auth/types/smsru-call-response.type.js';
import { VerificationStatus } from '@/auth/types/verificationStatus.js';
import { AppException } from '@/common/exceptions/app.exceptions.js';
import {
  ERROR_DEFINITIONS,
  ErrorCode,
} from '@/common/exceptions/error-codes.js';
import appConfig from '@/config/app.config.js';
import { AppSuccessResponse } from '@/types/app-response.types.js';

const { smsru } = appConfig();

@Injectable()
export class SmsRuService {
  constructor(
    @InjectRepository(CallVerification)
    private readonly CallVerificationRepository: Repository<CallVerification>,
  ) {}

  async createApplication(
    phoneNumber: string,
  ): Promise<AppSuccessResponse<SubmitReverseCallResponseDto>> {
    const application = await this.CallVerificationRepository.findOne({
      where: { phoneNumber },
    });
    const now = Date.now();

    if (application) {
      const dataExpired = application.expiresAt;
      if (dataExpired.getTime() > now) {
        const code = SmsRuErrorCode.CallExpired;
        const definition = SMS_RU_ERROR_DEFINITION[code];
        throw new AppException(code, definition);
      }
      if (application.status === VerificationStatus.Pending) {
        const code = SmsRuErrorCode.StillPending;
        const definition = SMS_RU_ERROR_DEFINITION[code];
        throw new AppException(code, definition);
      }
    }
    let responseParsed: SmsruReverseCallAddResponse;
    try {
      const response = await fetch(
        `https://sms.ru/callcheck/add?phone=${phoneNumber}&api_id=${smsru.apikey}&json=1`,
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

    if (responseParsed.status === 'OK' && responseParsed.status_code === 100) {
      const temporaryToken = randomBytes(32).toString('base64');
      const temporaryTokenHash = createHash('sha256')
        .update(temporaryToken)
        .digest('hex');
      const expiresAt = new Date(Date.now() + 11 * 60 * 1000);

      const newValues: DeepPartial<CallVerification> = {
        phoneNumber,
        callPhone: responseParsed.call_phone,
        callPhoneHtml: responseParsed.call_phone_html,
        expiresAt,
        status: VerificationStatus.Pending,
        temporaryTokenHash,
        check_id: responseParsed.check_id,
      };

      await this.CallVerificationRepository.save(newValues);

      return {
        success: true,
        data: {
          callPhone: responseParsed.call_phone,
          callPhoneHtml: responseParsed.call_phone_html,
          expiresAt,
          temporaryToken,
        },
      };
    }
    const code = ErrorCode.ServiceUnavailable;
    const status = ERROR_DEFINITIONS[code];
    throw new AppException(code, status);
  }

  async webhookProcessing(dto: SmsRuWebhookDto): Promise<string> {
    if (!smsru.apikey) {
      const code = ErrorCode.ServiceUnavailable;
      throw new AppException(code, ERROR_DEFINITIONS[code]);
    }

    const expectedHash = createHash('sha256')
      .update(smsru.apikey + dto.data.join(''))
      .digest();
    const receivedHash = Buffer.from(dto.hash, 'hex');
    if (
      receivedHash.length !== expectedHash.length ||
      !timingSafeEqual(expectedHash, receivedHash)
    ) {
      throw new ForbiddenException();
    }

    const [type, checkId, eventStatus] = dto.data[0]
      .replaceAll('\r\n', '\n')
      .split('\n');
    if (
      type !== 'callcheck_status' ||
      !checkId ||
      (eventStatus !== '401' && eventStatus !== '402')
    ) {
      return '100';
    }

    const application = await this.CallVerificationRepository.findOne({
      select: { id: true, expiresAt: true },
      where: { check_id: checkId, status: VerificationStatus.Pending },
    });
    if (!application) return '100';

    const where = { id: application.id, status: VerificationStatus.Pending };

    if (application.expiresAt.getTime() <= Date.now()) {
      await this.CallVerificationRepository.update(where, {
        status: VerificationStatus.Expired,
      });
      return '100';
    }

    const status = await this.getCallStatus(checkId, smsru.apikey);
    if (!status) {
      const code = ErrorCode.ServiceUnavailable;
      throw new AppException(code, ERROR_DEFINITIONS[code]);
    }

    await this.CallVerificationRepository.update(
      {
        ...where,
        expiresAt: Raw((column) => `${column} > CURRENT_TIMESTAMP`),
      },
      { status },
    );
    return '100';
  }

  private async getCallStatus(checkId: string, apiKey: string) {
    try {
      const params = new URLSearchParams({
        api_id: apiKey,
        check_id: checkId,
        json: '1',
      });
      const response = await fetch(`https://sms.ru/callcheck/status?${params}`);

      if (!response.ok) return null;

      const result: {
        status: string;
        status_code: number;
        check_status: string | number;
      } = await response.json();
      if (result?.status !== 'OK' || result.status_code !== 100) return null;

      switch (result.check_status) {
        case 401:
        case '401':
          return VerificationStatus.Verified;
        case 402:
        case '402':
          return VerificationStatus.Expired;
        default:
          return null;
      }
    } catch {
      return null;
    }
  }
}
