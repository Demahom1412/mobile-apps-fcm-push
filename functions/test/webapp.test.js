'use strict';

const mockSend = jest.fn();

jest.mock('../hms', () => {
  class HmsError extends Error {
    constructor(message, hmsCode) {
      super(message);
      this.name = 'HmsError';
      this.hmsCode = hmsCode;
    }
  }
  class HmsInvalidTokenError extends HmsError {
    constructor(message, hmsCode) {
      super(message, hmsCode);
      this.name = 'HmsInvalidTokenError';
    }
  }
  return {
    HmsClient: jest.fn().mockImplementation(() => ({ send: mockSend })),
    HmsError,
    HmsInvalidTokenError,
  };
});

const { buildApp } = require('../webapp');

const VALID_BODY = {
  push_token: 'hms-token-abc',
  message: 'Hello',
  title: 'Title',
  registration_info: { webhook_id: 'webhook-1', app_id: 'io.homeassistant.companion.android.hms' },
};

describe('webapp routes', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockResolvedValue('hms-request-id');
    app = buildApp({ logger: false });
  });

  afterEach(async () => {
    await app.close();
  });

  test('GET /health returns ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  test('POST /api/sendPush/android/v1 sends via HMS and returns 201', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/sendPush/android/v1',
      payload: { ...VALID_BODY, push_token: 'token-android-v1' },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.messageId).toBe('hms-request-id');
    expect(body.target).toBe('token-android-v1');
    expect(body.sentPayload.data.message).toBe('Hello');
    expect(body.rateLimits).toMatchObject({
      attempts: 1,
      successful: 1,
      errors: 0,
      total: 1,
      maximum: 500,
      remaining: 499,
    });
    expect(body.rateLimits.resetsAt).toBeDefined();

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Hello', title: 'Title', webhook_id: 'webhook-1' }),
      'token-android-v1',
      expect.any(Object),
    );
  });

  test('POST /push aliases the android v1 handler', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: 'token-alias' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().target).toBe('token-alias');
    expect(mockSend).toHaveBeenCalled();
  });

  test('accepts HMS tokens without a colon', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: 'IQAAAACy0f9bAADkkkkkkkNoColon' },
    });
    expect(response.statusCode).toBe(201);
  });

  test('returns 403 when the token is missing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { message: 'Hello', registration_info: {} },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ errorMessage: 'You did not send a token!' });
    expect(mockSend).not.toHaveBeenCalled();
  });

  test('returns 429 once the daily limit is exceeded', async () => {
    const token = 'token-rate-limited';
    // MAX_NOTIFICATIONS_PER_DAY defaults to 500
    for (let i = 0; i < 500; i++) {
      const ok = await app.inject({
        method: 'POST',
        url: '/push',
        payload: { ...VALID_BODY, push_token: token },
      });
      expect(ok.statusCode).toBe(201);
    }

    const limited = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: token },
    });

    expect(limited.statusCode).toBe(429);
    const body = limited.json();
    expect(body.errorType).toBe('RateLimited');
    expect(body.target).toBe(token);
    expect(body.rateLimits.remaining).toBe(0);
  });

  test('command messages do not consume rate limit', async () => {
    const token = 'token-command';
    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: token, message: 'command_update_sensors' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().rateLimits.successful).toBe(0);
  });

  test('returns 500 InvalidToken when HMS rejects the token', async () => {
    const { HmsInvalidTokenError } = require('../hms');
    mockSend.mockRejectedValueOnce(new HmsInvalidTokenError('token invalid', '80300007'));

    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: 'token-invalid' },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      errorType: 'InvalidToken',
      errorCode: '80300007',
      errorStep: 'sendNotification',
    });
  });

  test('returns 500 InternalError for other HMS failures', async () => {
    const { HmsError } = require('../hms');
    mockSend.mockRejectedValueOnce(new HmsError('boom', '80300010'));

    const response = await app.inject({
      method: 'POST',
      url: '/push',
      payload: { ...VALID_BODY, push_token: 'token-error' },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      errorType: 'InternalError',
      errorStep: 'sendNotification',
      message: 'boom',
    });
  });

  test('POST /api/checkRateLimits returns current limits', async () => {
    await app.inject({ method: 'POST', url: '/push', payload: VALID_BODY });

    const response = await app.inject({
      method: 'POST',
      url: '/api/checkRateLimits',
      payload: { push_token: VALID_BODY.push_token },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.target).toBe(VALID_BODY.push_token);
    expect(body.rateLimits.successful).toBe(1);
  });
});
