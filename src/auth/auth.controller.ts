import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';

import { AuthService } from '@/auth/auth.service.js';
import { SmsRuWebhookDto } from '@/auth/dto/sms-ru-webhook.dto.js';
import { PhoneNumberPipe } from '@/auth/pipes/phone-number.pipe.js';
import { SmsRuService } from '@/auth/sms-ru.service.js';
import { VerificationStatus } from '@/auth/types/verificationStatus.js';
import { SessionGuard } from '@/sessions/guards/session.guard.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly AuthService: AuthService,
    private readonly adapterHost: HttpAdapterHost,
    private readonly SmsRuService: SmsRuService,
  ) {}
  private readonly logger = new Logger(AuthService.name);

  @Post('/reverse-call')
  async submitReverseCall(
    @Body('phoneNumber', PhoneNumberPipe) phoneNumber: string,
    @Res({ passthrough: true }) res: unknown,
  ) {
    const response = await this.SmsRuService.createApplication(phoneNumber);

    this.adapterHost.httpAdapter.setCookie(
      res,
      'token',
      response.data.temporaryToken,
      {
        sameSite: 'strict',
        httpOnly: true,
        secure: true,
        maxAge: Math.floor(
          (response.data.expiresAt.getTime() - Date.now()) / 1000,
        ),
      },
    );

    const {
      data: { temporaryToken, ...restData },
      ...restResponse
    } = response;

    return {
      ...restResponse,
      data: restData,
    };
  }

  @Get('check')
  @Header('Cache-Control', 'no-store')
  async verifyAndCreateSession(
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    const tmpToken = req.cookies.token;

    if (!tmpToken) {
      throw new NotFoundException('Cookie not found');
    }
    const response = await this.AuthService.verifyAndCreateSession(tmpToken);
    if (
      response.data.status === VerificationStatus.Verified &&
      response.data.token
    ) {
      this.adapterHost.httpAdapter.setCookie(
        res,
        'token',
        response.data.token,
        {
          sameSite: 'strict',
          httpOnly: true,
          maxAge: Math.floor(
            (response.data.expiresAt.getTime() - Date.now()) / 1000,
          ),
          secure: true,
        },
      );

      const {
        data: { token, ...cleanData },
        ...restResponse
      } = response;

      return { ...restResponse, data: cleanData };
    }
    return response;
  }

  @Post('/webhooks/smsru')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(NoFilesInterceptor())
  postWebhooksSmsRu(@Body() dto: SmsRuWebhookDto) {
    return this.SmsRuService.webhookProcessing(dto);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(SessionGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: unknown) {
    const sessionId = req.context.sessionId;

    if (!sessionId) {
      throw new UnauthorizedException();
    }
    const wasLogout = await this.AuthService.logout(sessionId);
    if (wasLogout) {
      await this.adapterHost.httpAdapter.clearCookie(res, 'token');
    }
    return;
  }
}
