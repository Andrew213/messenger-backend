import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthController } from '@/auth/auth.controller.js';
import { AuthService } from '@/auth/auth.service.js';
import { CallVerification } from '@/auth/entities/call-verification.entity.js';
import { PhoneVerification } from '@/auth/entities/phone-verification.entity.js';
import { SmsRuService } from '@/auth/sms-ru.service.js';
import { SessionGuard } from '@/sessions/guards/session.guard.js';
import { SessionModule } from '@/sessions/session.module.js';
import { UsersModule } from '@/users/users.module.js';
@Module({
  imports: [
    TypeOrmModule.forFeature([PhoneVerification, CallVerification]),
    SessionModule,
    UsersModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, SmsRuService, SessionGuard],
})
export class AuthModule {}
