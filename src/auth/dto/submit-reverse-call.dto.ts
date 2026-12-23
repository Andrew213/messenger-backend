import { IsDate, IsNotEmpty, IsString } from 'class-validator';

export class SubmitReverseCallDto {
  @IsString()
  @IsNotEmpty()
  phoneNumber!: string;
}

export class SubmitReverseCallResponseDto {
  @IsString()
  callPhone!: string;
  @IsString()
  callPhoneHtml!: string;

  @IsDate()
  expiresAt!: Date;

  @IsString()
  temporaryToken!: string;
}
