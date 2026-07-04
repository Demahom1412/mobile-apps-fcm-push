'use strict';

const android = require('../android');

function makeRequest(body = {}) {
  return { body: { registration_info: { webhook_id: 'webhook-1' }, ...body } };
}

describe('android.createPayload', () => {
  test('puts message, title and webhook_id into data', () => {
    const { updateRateLimits, payload } = android.createPayload(
      makeRequest({ message: 'Hello', title: 'Title' }),
    );

    expect(updateRateLimits).toBe(true);
    expect(payload.data).toMatchObject({
      message: 'Hello',
      title: 'Title',
      webhook_id: 'webhook-1',
    });
  });

  test('maps ttl and priority to the android config', () => {
    const { payload } = android.createPayload(
      makeRequest({ message: 'Hello', data: { ttl: 0, priority: 'high' } }),
    );

    expect(payload.android.priority).toBe('high');
    // ttl of 0 is falsy so it is not set (upstream behavior, kept as-is)
    expect(payload.android.ttl).toBeUndefined();

    const { payload: payload2 } = android.createPayload(
      makeRequest({ message: 'Hello', data: { ttl: 86400 } }),
    );
    expect(payload2.android.ttl).toBe(86400);
  });

  test('stringifies known android notification keys into data', () => {
    const { payload } = android.createPayload(
      makeRequest({ message: 'Hello', data: { channel: 'alarm', sticky: true, importance: 'high' } }),
    );

    expect(payload.data.channel).toBe('alarm');
    expect(payload.data.sticky).toBe('true');
    expect(payload.data.importance).toBe('high');
  });

  test('converts web-style actions into flat action_N_* keys', () => {
    const { payload } = android.createPayload(
      makeRequest({
        message: 'Hello',
        data: {
          actions: [
            { action: 'open', title: 'Open', uri: 'https://example.com' },
            { action: 'dismiss', title: 'Dismiss' },
          ],
        },
      }),
    );

    expect(payload.data.action_1_key).toBe('open');
    expect(payload.data.action_1_title).toBe('Open');
    expect(payload.data.action_1_uri).toBe('https://example.com');
    expect(payload.data.action_2_key).toBe('dismiss');
  });

  test('does not update rate limits for command messages', () => {
    const { updateRateLimits } = android.createPayload(
      makeRequest({ message: 'request_location_update' }),
    );
    expect(updateRateLimits).toBe(false);

    const { updateRateLimits: updateRateLimits2 } = android.createPayload(
      makeRequest({ message: 'command_screen_on' }),
    );
    expect(updateRateLimits2).toBe(false);
  });
});
