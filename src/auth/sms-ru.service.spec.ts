import { createHash } from 'node:crypto';

import { ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';

import { CallVerification } from '@/auth/entities/call-verification.entity.js';
import { SmsRuService } from '@/auth/sms-ru.service.js';
import { VerificationStatus } from '@/auth/types/verificationStatus.js';

vi.mock('@/config/app.config.js', () => ({
  default: () => ({ smsru: { apikey: 'test-key' } }),
}));

function signed(...data: string[]) {
  const hash = createHash('sha256')
    .update('test-key' + data.join(''))
    .digest('hex');
  return { data, hash };
}

function statusResponse(check_status: string | number) {
  return Response.json({ status: 'OK', status_code: 100, check_status });
}

describe('SmsRuService.webhookProcessing', () => {
  const repository = { findOne: vi.fn(), update: vi.fn() };
  const service = new SmsRuService(
    repository as unknown as Repository<CallVerification>,
  );
  const request = vi.fn<typeof fetch>();
  const call = 'callcheck_status\n123-456\n401\n1797418504';
  const pending = { id: 'one', status: VerificationStatus.Pending };

  function application() {
    return {
      ...pending,
      check_id: '123-456',
      expiresAt: new Date(Date.now() + 60000),
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', request);
    repository.findOne.mockResolvedValue(application());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects a tampered batch before accessing the database', async () => {
    const dto = signed('test\n1', call);
    dto.data.reverse();
    await expect(service.webhookProcessing(dto)).rejects.toThrow(
      ForbiddenException,
    );
    expect(repository.findOne).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('ignores later events when the first event is a test', async () => {
    const dto = signed(
      'test\n1',
      call,
      'sms_status\n1\n401',
      'callcheck_status\n123-456\n400',
    );
    await expect(service.webhookProcessing(dto)).resolves.toBe('100');
    expect(repository.findOne).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('checks only the first call', async () => {
    request.mockResolvedValue(statusResponse('401'));
    await expect(
      service.webhookProcessing(signed(call, call.replace('456', '457'))),
    ).resolves.toBe('100');
    expect(repository.findOne).toHaveBeenCalledTimes(1);
    expect(repository.findOne).toHaveBeenCalledWith({
      select: { id: true, expiresAt: true },
      where: {
        check_id: '123-456',
        status: VerificationStatus.Pending,
      },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('check_id=123-456&'),
      expect.anything(),
    );
    expect(repository.update).toHaveBeenCalledWith(
      { ...pending, expiresAt: expect.objectContaining({ type: 'raw' }) },
      { status: VerificationStatus.Verified },
    );
  });

  it('acknowledges unknown or already processed requests', async () => {
    repository.findOne.mockResolvedValue(null);
    await expect(service.webhookProcessing(signed(call))).resolves.toBe('100');
    expect(request).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('expires stale requests locally', async () => {
    repository.findOne.mockResolvedValue({
      ...application(),
      expiresAt: new Date(0),
    });
    await service.webhookProcessing(signed(call));
    expect(request).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith(pending, {
      status: VerificationStatus.Expired,
    });
  });

  it('uses the provider result even if the notification says confirmed', async () => {
    request.mockResolvedValue(statusResponse(402));
    await service.webhookProcessing(signed(call));
    expect(repository.update).toHaveBeenCalledWith(
      expect.objectContaining(pending),
      { status: VerificationStatus.Expired },
    );
  });

  it.each([
    () => statusResponse('400'),
    () =>
      Response.json({ status: 'OK', status_code: 100, check_status: ['401'] }),
    () =>
      Response.json({ status: 'ERROR', status_code: 202, check_status: '401' }),
    () => new Response('invalid json'),
    () => new Response(null, { status: 503 }),
  ])(
    'leaves the request pending if confirmation is unavailable',
    async (response) => {
      request.mockResolvedValue(response());
      await expect(
        service.webhookProcessing(signed(call)),
      ).rejects.toMatchObject({ code: 503 });
      expect(repository.update).not.toHaveBeenCalled();
    },
  );

  it('requests retry on a network failure', async () => {
    request.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.webhookProcessing(signed(call))).rejects.toMatchObject(
      { code: 503 },
    );
    expect(repository.update).not.toHaveBeenCalled();
  });
});
