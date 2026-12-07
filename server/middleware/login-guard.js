/**
 * 登录失败锁定（进程内存，重启自动清空）
 * - 同一用户名连续失败 MAX_FAILS 次 → 锁定 LOCK_MS
 * - 登录成功 / 管理员重置密码 → 清除计数与锁定
 */
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

// username(lower) -> { fails, lockedUntil }
const attempts = new Map();

function keyOf(username) {
  return String(username || '').trim().toLowerCase();
}

// 返回 { locked:true, remainMs } 或 { locked:false, fails }
function check(username) {
  const a = attempts.get(keyOf(username));
  if (a && a.lockedUntil && Date.now() < a.lockedUntil) {
    return { locked: true, remainMs: a.lockedUntil - Date.now(), fails: a.fails };
  }
  return { locked: false, fails: a ? a.fails : 0 };
}

function fail(username) {
  const k = keyOf(username);
  const a = attempts.get(k) || { fails: 0, lockedUntil: 0 };
  a.fails += 1;
  if (a.fails >= MAX_FAILS) {
    a.lockedUntil = Date.now() + LOCK_MS;
  }
  attempts.set(k, a);
  return { fails: a.fails, lockedUntil: a.lockedUntil };
}

function reset(username) {
  attempts.delete(keyOf(username));
}

module.exports = { check, fail, reset, MAX_FAILS, LOCK_MS };
