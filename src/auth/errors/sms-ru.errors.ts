import { HttpStatus } from '@nestjs/common';

import { ErrorDefinition } from '@/common/exceptions/error-codes.js';

export enum SmsRuErrorCode {
  CallExpired = 'REVERSE_CALL_EXPIRED',
  StillPending = 'REVERSE_CALL_PENDING',
  ApplicationNotFound = 'INCORRECT_PHONE_NUMBER',
}

export const SMS_RU_ERROR_DEFINITION: Record<SmsRuErrorCode, ErrorDefinition> =
  {
    [SmsRuErrorCode.CallExpired]: {
      message: 'Verification request has expired',
      status: HttpStatus.GONE,
    },
    [SmsRuErrorCode.StillPending]: {
      message: 'A verification request is already pending',
      status: HttpStatus.CONFLICT,
    },
    [SmsRuErrorCode.ApplicationNotFound]: {
      message: 'Incorrect phone number',
      status: HttpStatus.NOT_FOUND,
    },
  };
