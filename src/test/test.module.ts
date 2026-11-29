import { Module } from '@nestjs/common';

import { TestController } from '@/test/test.controller.js';

@Module({
  controllers: [TestController],
})
export class TestModule {}
