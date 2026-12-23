import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCallVerificationFields1798038859000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "call_verifications"
        ADD COLUMN "call_phone_html" varchar NOT NULL DEFAULT '',
        ADD COLUMN "temporary_token_hash" varchar NOT NULL DEFAULT ''
    `);
    await queryRunner.query(`
      ALTER TABLE "call_verifications"
        ALTER COLUMN "call_phone_html" DROP DEFAULT,
        ALTER COLUMN "temporary_token_hash" DROP DEFAULT
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "call_verifications"
        DROP COLUMN "temporary_token_hash",
        DROP COLUMN "call_phone_html"
    `);
  }
}
