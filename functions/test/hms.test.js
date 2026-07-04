'use strict';

const { HmsClient, HmsError, HmsInvalidTokenError } = require('../hms');

function oauthResponse(token = 'access-token-1', expiresIn = 3600) {
  return {
    ok: true,
    json: async () => ({ access_token: token, expires_in: expiresIn }),
  };
}

function pushResponse(code, msg = 'ok', requestId = 'req-123') {
  return {
    ok: true,
    json: async () => ({ code, msg, requestId }),
  };
}

describe('HmsClient', () => {
  let client;

  beforeEach(() => {
    client = new HmsClient({
      appId: '118023371',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('sends a data message and returns the requestId on success', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80000000'));

    const requestId = await client.send({ message: 'hello' }, 'hms-token', {
      ttl: '86400s',
      priority: 'high',
    });

    expect(requestId).toBe('req-123');
    expect(global.fetch).toHaveBeenCalledTimes(2);

    // OAuth call
    const [oauthUrl, oauthOpts] = global.fetch.mock.calls[0];
    expect(oauthUrl).toBe('https://oauth-login.cloud.huawei.com/oauth2/v3/token');
    expect(oauthOpts.body).toContain('grant_type=client_credentials');
    expect(oauthOpts.body).toContain('client_id=client-id');

    // Push call
    const [pushUrl, pushOpts] = global.fetch.mock.calls[1];
    expect(pushUrl).toBe('https://push-api.cloud.huawei.com/v1/118023371/messages:send');
    expect(pushOpts.headers.Authorization).toBe('Bearer access-token-1');
    const body = JSON.parse(pushOpts.body);
    expect(body.validate_only).toBe(false);
    expect(body.message.token).toEqual(['hms-token']);
    expect(body.message.android.urgency).toBe('HIGH');
    expect(body.message.android.ttl).toBe('86400');
    expect(JSON.parse(body.message.data)).toEqual({ message: 'hello' });
    // Data-only message: no notification field
    expect(body.message.notification).toBeUndefined();
  });

  test('reuses the cached OAuth token for subsequent sends', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80000000'))
      .mockResolvedValueOnce(pushResponse('80000000', 'ok', 'req-456'));

    await client.send({ a: '1' }, 'hms-token');
    const requestId = await client.send({ a: '2' }, 'hms-token');

    expect(requestId).toBe('req-456');
    // 1 OAuth call + 2 push calls
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test('refreshes the OAuth token and retries once on code 80200003', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse('stale-token'))
      .mockResolvedValueOnce(pushResponse('80200003', 'token expired'))
      .mockResolvedValueOnce(oauthResponse('fresh-token'))
      .mockResolvedValueOnce(pushResponse('80000000', 'ok', 'req-retry'));

    const requestId = await client.send({ a: '1' }, 'hms-token');

    expect(requestId).toBe('req-retry');
    expect(global.fetch).toHaveBeenCalledTimes(4);
    const retryOpts = global.fetch.mock.calls[3][1];
    expect(retryOpts.headers.Authorization).toBe('Bearer fresh-token');
  });

  test('does not retry more than once on repeated 80200003', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80200003', 'token expired'))
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80200003', 'token expired'));

    await expect(client.send({ a: '1' }, 'hms-token')).rejects.toThrow(HmsError);
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  test('throws HmsInvalidTokenError on code 80300007', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80300007', 'all tokens invalid'));

    await expect(client.send({ a: '1' }, 'bad-token')).rejects.toThrow(HmsInvalidTokenError);
  });

  test('throws HmsInvalidTokenError on partial success code 80100000', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80100000', 'partial success'));

    await expect(client.send({ a: '1' }, 'bad-token')).rejects.toThrow(HmsInvalidTokenError);
  });

  test('throws HmsError with the HMS code for other errors', async () => {
    global.fetch
      .mockResolvedValueOnce(oauthResponse())
      .mockResolvedValueOnce(pushResponse('80300010', 'app disabled'));

    await expect(client.send({ a: '1' }, 'hms-token')).rejects.toMatchObject({
      name: 'HmsError',
      hmsCode: '80300010',
    });
  });

  test('throws HmsError when the OAuth request fails', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'bad creds' });

    await expect(client.send({ a: '1' }, 'hms-token')).rejects.toThrow(/OAuth token request failed/);
  });
});
