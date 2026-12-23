import {
  ArrayNotEmpty,
  IsArray,
  IsHexadecimal,
  IsString,
  Length,
} from 'class-validator';

export class SmsRuWebhookDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  data!: string[];

  @IsString()
  @IsHexadecimal()
  @Length(64, 64)
  hash!: string;
}
