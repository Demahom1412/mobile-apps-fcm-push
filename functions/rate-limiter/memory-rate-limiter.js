'use strict';

/**
 * @typedef {import('./util').RateLimits} RateLimits
 * @typedef {import('./util').RateLimitStatus} RateLimitStatus
 */

/**
 * Gets today's date in UTC as YYYYMMDD, so counters reset at midnight UTC.
 *
 * @returns {string}
 */
function getTodayUtc() {
  return new Date().toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * In-memory rate limiter for a single-instance, self-hosted deployment.
 * Counters are kept per push token and reset at midnight UTC (counters
 * from previous days are discarded lazily on access).
 *
 * Not suitable for multi-instance deployments: state is process-local.
 */
class MemoryRateLimiter {
  /**
   * @param {number} maxNotificationsPerDay - Maximum notifications allowed per day
   */
  constructor(maxNotificationsPerDay) {
    this.maxNotificationsPerDay = maxNotificationsPerDay;
    /** @type {Map<string, {day: string, attemptsCount: number, deliveredCount: number, errorCount: number, totalCount: number}>} */
    this.counters = new Map();
  }

  _getEntry(token) {
    const day = getTodayUtc();
    let entry = this.counters.get(token);
    if (!entry || entry.day !== day) {
      entry = { day, attemptsCount: 0, deliveredCount: 0, errorCount: 0, totalCount: 0 };
      this.counters.set(token, entry);
    }
    return entry;
  }

  /**
   * Checks the current rate limit status without modifying any counters.
   *
   * @param {string} token - The push notification token
   * @returns {Promise<RateLimitStatus>}
   */
  async checkRateLimit(token) {
    const entry = this._getEntry(token);
    return {
      isRateLimited: entry.deliveredCount >= this.maxNotificationsPerDay,
      shouldSendRateLimitNotification: entry.deliveredCount === this.maxNotificationsPerDay,
      rateLimits: this._getRateLimitsObject(entry),
    };
  }

  /**
   * Records a notification attempt and increments the attempts counter.
   *
   * @param {string} token - The push notification token
   * @returns {Promise<RateLimitStatus>}
   */
  async recordAttempt(token) {
    const entry = this._getEntry(token);
    entry.attemptsCount += 1;
    return {
      isRateLimited: entry.deliveredCount >= this.maxNotificationsPerDay,
      shouldSendRateLimitNotification: entry.deliveredCount === this.maxNotificationsPerDay,
      rateLimits: this._getRateLimitsObject(entry),
    };
  }

  /**
   * Records a successful notification delivery.
   *
   * @param {string} token - The push notification token
   * @returns {Promise<RateLimits>}
   */
  async recordSuccess(token) {
    const entry = this._getEntry(token);
    entry.deliveredCount += 1;
    entry.totalCount += 1;
    return this._getRateLimitsObject(entry);
  }

  /**
   * Records a failed notification delivery.
   *
   * @param {string} token - The push notification token
   * @returns {Promise<RateLimits>}
   */
  async recordError(token) {
    const entry = this._getEntry(token);
    entry.errorCount += 1;
    entry.totalCount += 1;
    return this._getRateLimitsObject(entry);
  }

  _getRateLimitsObject(entry) {
    const d = new Date();
    return {
      attempts: entry.attemptsCount,
      successful: entry.deliveredCount,
      errors: entry.errorCount,
      total: entry.totalCount,
      maximum: this.maxNotificationsPerDay,
      remaining: Math.max(0, this.maxNotificationsPerDay - entry.deliveredCount),
      resetsAt: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)),
    };
  }
}

module.exports = MemoryRateLimiter;
