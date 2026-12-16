const crypto = require('crypto');
const firebaseData = require('../../../firebase.data');

const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 8;
const loginFailures = new Map();

function getLoginAttemptKey({ schoolId, username, platformAdminMode, ip = '' }) {
  const identityKey = `${platformAdminMode ? 'platform' : String(schoolId || '').trim().toLowerCase()}:${String(username || '').trim().toLowerCase()}`;
  return ip ? `${identityKey}|ip:${String(ip).trim().toLowerCase()}` : identityKey;
}

function getSharedReference(key) {
  const firestore = firebaseData.getFirestore();
  const digest = crypto.createHash('sha256').update(key).digest('hex');
  return firestore.collection('authRateLimits').doc(digest);
}

async function isLoginRateLimited(key) {
  if (firebaseData.isFirebaseDataConfigured()) {
    try {
      const reference = getSharedReference(key);
      const snapshot = await reference.get();
      if (!snapshot.exists) return false;
      const attempt = snapshot.data();
      if (Number(attempt.expiresAt) <= Date.now()) {
        await reference.delete().catch(() => {});
        return false;
      }
      return Number(attempt.count) >= LOGIN_FAILURE_LIMIT;
    } catch (error) {
      console.warn('[auth.rate-limit] Shared failure counter unavailable.');
      const attempt = loginFailures.get(key);
      if (!attempt) return false;
      if (attempt.expiresAt <= Date.now()) {
        loginFailures.delete(key);
        return false;
      }
      return attempt.count >= LOGIN_FAILURE_LIMIT;
    }
  }

  const attempt = loginFailures.get(key);
  if (!attempt) return false;
  if (attempt.expiresAt <= Date.now()) {
    loginFailures.delete(key);
    return false;
  }
  return attempt.count >= LOGIN_FAILURE_LIMIT;
}

async function recordLoginFailure(key) {
  if (firebaseData.isFirebaseDataConfigured()) {
    try {
      const firestore = firebaseData.getFirestore();
      const reference = getSharedReference(key);
      await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const now = Date.now();
        const existing = snapshot.exists ? snapshot.data() : null;
        if (!existing || Number(existing.expiresAt) <= now) {
          transaction.set(reference, { count: 1, expiresAt: now + LOGIN_FAILURE_WINDOW_MS });
          return;
        }
        transaction.set(reference, {
          count: Number(existing.count || 0) + 1,
          expiresAt: Number(existing.expiresAt),
        });
      });
    } catch (error) {
      console.warn('[auth.rate-limit] Failed to update shared failure counter.');
      const now = Date.now();
      const attempt = loginFailures.get(key);
      if (!attempt || attempt.expiresAt <= now) {
        loginFailures.set(key, { count: 1, expiresAt: now + LOGIN_FAILURE_WINDOW_MS });
      } else {
        attempt.count += 1;
      }
    }
    return;
  }

  const now = Date.now();
  const attempt = loginFailures.get(key);
  if (!attempt || attempt.expiresAt <= now) {
    loginFailures.set(key, { count: 1, expiresAt: now + LOGIN_FAILURE_WINDOW_MS });
    return;
  }
  attempt.count += 1;
}

async function clearLoginFailures(key) {
  if (firebaseData.isFirebaseDataConfigured()) {
    try {
      await getSharedReference(key).delete();
    } catch (error) {
      console.warn('[auth.rate-limit] Failed to clear shared failure counter.');
      loginFailures.delete(key);
    }
    return;
  }

  loginFailures.delete(key);
}

module.exports = {
  getLoginAttemptKey,
  isLoginRateLimited,
  recordLoginFailure,
  clearLoginFailures,
};