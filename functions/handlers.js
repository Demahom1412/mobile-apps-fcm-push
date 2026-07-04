'use strict';

const { HmsClient, HmsInvalidTokenError } = require('./hms');
const { MemoryRateLimiter } = require('./rate-limiter');

const MAX_NOTIFICATIONS_PER_DAY = parseInt(process.env.MAX_NOTIFICATIONS_PER_DAY || '500', 10);
const debug = process.env.DEBUG === 'true';

const hms = new HmsClient();
const rateLimiter = new MemoryRateLimiter(MAX_NOTIFICATIONS_PER_DAY);

async function handleCheckRateLimits(req, res) {
  const { push_token: token } = req.body;
  if (!token) {
    return res.status(403).send({ errorMessage: 'You did not send a token!' });
  }

  try {
    const rateLimitInfo = await rateLimiter.checkRateLimit(token);
    return res.status(200).send({
      target: token,
      rateLimits: rateLimitInfo.rateLimits,
    });
  } catch (err) {
    return handleError(req, res, { token }, 'getRateLimitDoc', err);
  }
}

async function handleRequest(req, res, payloadHandler) {
  if (debug) {
    console.debug('Handling request', { url: req.originalUrl, ip: req.ip });
  }
  const { push_token: token } = req.body;
  if (!token) {
    return res.status(403).send({ errorMessage: 'You did not send a token!' });
  }

  const { updateRateLimits, payload } = payloadHandler(req);

  payload.token = token;

  let rateLimitInfo;
  try {
    rateLimitInfo = await rateLimiter.checkRateLimit(token);
  } catch (err) {
    return handleError(req, res, payload, 'getRateLimitDoc', err);
  }

  if (updateRateLimits) {
    // Increment attempts count
    const attemptInfo = await rateLimiter.recordAttempt(token);

    if (attemptInfo.shouldSendRateLimitNotification) {
      try {
        await sendRateLimitedNotification(token);
      } catch (err) {
        handleError(req, res, payload, 'sendRateLimitNotification', err, false);
      }
    }

    if (attemptInfo.isRateLimited) {
      return res.status(429).send({
        errorType: 'RateLimited',
        message:
          'The given target has reached the maximum number of notifications allowed per day. Please try again later.',
        target: token,
        rateLimits: attemptInfo.rateLimits,
      });
    }
  }

  if (debug) {
    console.debug('Sending notification', JSON.stringify(payload));
  }

  let messageId;
  let rateLimits;
  try {
    messageId = await hms.send(payload.data, token, {
      ttl: payload.android?.ttl,
      priority: payload.android?.priority,
    });
    if (updateRateLimits) {
      rateLimits = await rateLimiter.recordSuccess(token);
    } else {
      rateLimits = rateLimitInfo.rateLimits;
    }
  } catch (err) {
    if (updateRateLimits) {
      await rateLimiter.recordError(token);
    }
    return handleError(req, res, payload, 'sendNotification', err);
  }

  return res.status(201).send({
    messageId,
    sentPayload: payload,
    target: token,
    rateLimits: rateLimits,
  });
}

function handleError(req, res, payload = {}, step, incomingError, shouldExit = true) {
  if (!incomingError) {
    incomingError = new Error('handleError was passed an undefined incomingError');
  }
  if (!(incomingError instanceof Error)) {
    incomingError = new Error(String(incomingError));
  }

  console.error(`Error during step "${step}":`, incomingError.message, {
    hmsCode: incomingError.hmsCode,
  });

  if (!shouldExit) {
    return true;
  }

  if (incomingError instanceof HmsInvalidTokenError) {
    return res.status(500).send({
      errorType: 'InvalidToken',
      errorCode: incomingError.hmsCode,
      errorStep: step,
      message: incomingError.message,
    });
  }

  return res.status(500).send({
    errorType: 'InternalError',
    errorCode: incomingError.hmsCode,
    errorStep: step,
    message: incomingError.message,
  });
}

async function sendRateLimitedNotification(token) {
  const d = new Date();
  const strMax = String(MAX_NOTIFICATIONS_PER_DAY);
  const data = {
    title: 'Notifications Rate Limited',
    message: `You have now sent more than ${MAX_NOTIFICATIONS_PER_DAY} notifications today. You will not receive new notifications until midnight UTC.`,
    rateLimited: 'true',
    maxNotificationsPerDay: strMax,
    resetsAt: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString(),
  };
  return hms.send(data, token, { priority: 'high' });
}

exports.handleRequest = handleRequest;
exports.handleCheckRateLimits = handleCheckRateLimits;
