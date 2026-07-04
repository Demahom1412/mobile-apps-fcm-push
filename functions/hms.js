'use strict';

/**
 * Minimal Huawei HMS Push Kit client using the native fetch API.
 *
 * Docs:
 * - OAuth: https://developer.huawei.com/consumer/en/doc/hmscore-common-References/oauth2-0000001212610981
 * - Push API: https://developer.huawei.com/consumer/en/doc/HMSCore-References/https-send-api-0000001050986197
 */

const OAUTH_URL = 'https://oauth-login.cloud.huawei.com/oauth2/v3/token';
const PUSH_API_BASE = 'https://push-api.cloud.huawei.com/v1';

// Refresh the cached access token this many milliseconds before it actually expires.
const TOKEN_REFRESH_MARGIN_MS = 60000;

// HMS result codes, returned inside the JSON response body.
const HMS_SUCCESS = '80000000';
const HMS_OAUTH_TOKEN_EXPIRED = '80200003';
const HMS_ALL_TOKENS_INVALID = '80300007';
// 80100000 = partial success; with a single target token it means the token failed.
const HMS_PARTIAL_SUCCESS = '80100000';

class HmsError extends Error {
  /**
   * @param {string} message
   * @param {string} hmsCode - The HMS result code from the response body
   */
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

class HmsClient {
  /**
   * @param {Object} [config]
   * @param {string} [config.appId] - Huawei App ID (defaults to HUAWEI_APP_ID env)
   * @param {string} [config.clientId] - OAuth client id (defaults to HUAWEI_CLIENT_ID env)
   * @param {string} [config.clientSecret] - OAuth client secret (defaults to HUAWEI_CLIENT_SECRET env)
   */
  constructor(config = {}) {
    this.appId = config.appId || process.env.HUAWEI_APP_ID;
    this.clientId = config.clientId || process.env.HUAWEI_CLIENT_ID;
    this.clientSecret = config.clientSecret || process.env.HUAWEI_CLIENT_SECRET;
    this.accessToken = null;
    this.tokenExpiresAt = 0; // epoch ms
  }

  /**
   * Returns a valid OAuth access token, fetching a new one if the cached
   * token is missing or expires within the refresh margin.
   *
   * @param {boolean} [forceRefresh=false] - Discard the cached token
   * @returns {Promise<string>}
   */
  async getAccessToken(forceRefresh = false) {
    if (!forceRefresh && this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const response = await fetch(OAUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new HmsError(`OAuth token request failed with HTTP ${response.status}: ${text}`, 'oauth');
    }

    const json = await response.json();
    if (!json.access_token) {
      throw new HmsError('OAuth response did not contain an access_token', 'oauth');
    }

    this.accessToken = json.access_token;
    this.tokenExpiresAt = Date.now() + json.expires_in * 1000 - TOKEN_REFRESH_MARGIN_MS;
    return this.accessToken;
  }

  /**
   * Sends a data-only push message to a single HMS token.
   *
   * @param {Record<string, string>} dataMap - Flat string map delivered as message data
   * @param {string} hmsToken - Target device push token
   * @param {Object} [options]
   * @param {number|string} [options.ttl] - Time to live (seconds, e.g. "86400" or "86400s")
   * @param {string} [options.priority] - "high" or "normal"
   * @returns {Promise<string>} The Huawei requestId (used as messageId)
   * @throws {HmsInvalidTokenError} If the target token is invalid/unregistered
   * @throws {HmsError} For any other HMS failure
   */
  async send(dataMap, hmsToken, options = {}) {
    return this._sendWithRetry(dataMap, hmsToken, options, true);
  }

  async _sendWithRetry(dataMap, hmsToken, options, allowRetry) {
    const accessToken = await this.getAccessToken();

    const android = {
      urgency: options.priority === 'high' ? 'HIGH' : 'NORMAL',
    };
    if (options.ttl !== undefined) {
      // HMS expects a string duration in seconds, e.g. "86400s" is not valid; "86400" is.
      android.ttl = String(options.ttl).replace(/s$/, '');
    }

    const message = {
      validate_only: false,
      message: {
        data: JSON.stringify(dataMap),
        android,
        token: [hmsToken],
      },
    };

    const response = await fetch(`${PUSH_API_BASE}/${this.appId}/messages:send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(message),
    });

    let json;
    try {
      json = await response.json();
    } catch {
      throw new HmsError(`HMS push API returned non-JSON response (HTTP ${response.status})`, 'invalid-response');
    }

    const { code, msg, requestId } = json;

    if (code === HMS_SUCCESS) {
      return requestId;
    }

    if (code === HMS_OAUTH_TOKEN_EXPIRED && allowRetry) {
      // Access token expired server side: refresh once and retry.
      await this.getAccessToken(true);
      return this._sendWithRetry(dataMap, hmsToken, options, false);
    }

    if (code === HMS_ALL_TOKENS_INVALID || code === HMS_PARTIAL_SUCCESS) {
      throw new HmsInvalidTokenError(`HMS rejected the push token: ${msg} (code ${code})`, code);
    }

    throw new HmsError(`HMS push failed: ${msg} (code ${code})`, code);
  }
}

module.exports = {
  HmsClient,
  HmsError,
  HmsInvalidTokenError,
};
