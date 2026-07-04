'use strict';

const MemoryRateLimiter = require('../../rate-limiter/memory-rate-limiter');

const TOKEN = 'hms-token';

describe('MemoryRateLimiter', () => {
  test('starts with empty counters', async () => {
    const limiter = new MemoryRateLimiter(500);
    const status = await limiter.checkRateLimit(TOKEN);

    expect(status.isRateLimited).toBe(false);
    expect(status.shouldSendRateLimitNotification).toBe(false);
    expect(status.rateLimits).toMatchObject({
      attempts: 0,
      successful: 0,
      errors: 0,
      total: 0,
      maximum: 500,
      remaining: 500,
    });
    expect(status.rateLimits.resetsAt).toBeInstanceOf(Date);
  });

  test('counts attempts, successes and errors separately', async () => {
    const limiter = new MemoryRateLimiter(500);
    await limiter.recordAttempt(TOKEN);
    await limiter.recordSuccess(TOKEN);
    await limiter.recordAttempt(TOKEN);
    const rateLimits = await limiter.recordError(TOKEN);

    expect(rateLimits).toMatchObject({
      attempts: 2,
      successful: 1,
      errors: 1,
      total: 2,
      remaining: 499,
    });
  });

  test('keeps counters isolated per token', async () => {
    const limiter = new MemoryRateLimiter(500);
    await limiter.recordSuccess('token-a');
    const status = await limiter.checkRateLimit('token-b');

    expect(status.rateLimits.successful).toBe(0);
  });

  test('rate limits when the delivered count reaches the maximum', async () => {
    const limiter = new MemoryRateLimiter(2);
    await limiter.recordSuccess(TOKEN);
    await limiter.recordSuccess(TOKEN);

    const status = await limiter.recordAttempt(TOKEN);
    expect(status.isRateLimited).toBe(true);
    expect(status.shouldSendRateLimitNotification).toBe(true);
    expect(status.rateLimits.remaining).toBe(0);

    // One over the limit: still limited, but no second notification
    await limiter.recordSuccess(TOKEN);
    const statusOver = await limiter.recordAttempt(TOKEN);
    expect(statusOver.isRateLimited).toBe(true);
    expect(statusOver.shouldSendRateLimitNotification).toBe(false);
  });

  test('resets counters on a new UTC day', async () => {
    const limiter = new MemoryRateLimiter(500);
    await limiter.recordSuccess(TOKEN);

    // Simulate the entry being from a previous day
    limiter.counters.get(TOKEN).day = '20200101';

    const status = await limiter.checkRateLimit(TOKEN);
    expect(status.rateLimits.successful).toBe(0);
    expect(status.rateLimits.remaining).toBe(500);
  });
});
