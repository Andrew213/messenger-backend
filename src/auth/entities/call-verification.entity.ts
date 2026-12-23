import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { VerificationStatus } from '../types/verificationStatus.js';

@Entity({ name: 'call_verifications', schema: 'public' })
export class CallVerification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'phone_number' })
  phoneNumber!: string;

  @Column({ name: 'check_id', unique: true })
  check_id!: string;

  @Column({ name: 'call_phone' })
  callPhone!: string;

  @Column({ name: 'call_phone_html' })
  callPhoneHtml!: string;

  @Column({ name: 'temporary_token_hash' })
  temporaryTokenHash!: string;

  @Column({
    name: 'status',
    type: 'enum',
    enum: VerificationStatus,
    default: VerificationStatus.Pending,
  })
  status!: VerificationStatus;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;
}
