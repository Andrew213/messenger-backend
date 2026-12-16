import { MigrationInterface, QueryRunner } from "typeorm";

export class Init1797422738154 implements MigrationInterface {
    name = 'Init1797422738154'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "call_verifications" ADD "check_id" character varying NOT NULL`);
        await queryRunner.query(`ALTER TABLE "call_verifications" ADD CONSTRAINT "UQ_7f713e1645cdbd97cc9b080c5f0" UNIQUE ("check_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "call_verifications" DROP CONSTRAINT "UQ_7f713e1645cdbd97cc9b080c5f0"`);
        await queryRunner.query(`ALTER TABLE "call_verifications" DROP COLUMN "check_id"`);
    }

}
