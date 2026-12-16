import { MigrationInterface, QueryRunner } from 'typeorm';

export class Init1797413497713 implements MigrationInterface {
  name = 'Init1797413497713';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."call_verifications_status_enum" AS ENUM('pending', 'verified', 'expired', 'consumed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "call_verifications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "phone_number" character varying NOT NULL, "check_id" character varying NOT NULL, "call_phone" character varying NOT NULL, "status" "public"."call_verifications_status_enum" NOT NULL DEFAULT 'pending', "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_7f713e1645cdbd97cc9b080c5f0" UNIQUE ("check_id"), CONSTRAINT "PK_25657d96d32e08cdd30dfab140c" PRIMARY KEY ("id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "call_verifications"`);
    await queryRunner.query(
      `DROP TYPE "public"."call_verifications_status_enum"`,
    );
  }
}
