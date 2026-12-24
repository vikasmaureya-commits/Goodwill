"""Goodwill business rules, moved out of the browser (src/trust/honesty.js, src/profile/roles.js).
Pure functions, no I/O, so they are easy to test. Money is always in euro cents."""
import math


def js_round(x: float) -> int:
    """Half up, like Math.round in the prototype (Python's round(10.5) would give 10)."""
    return math.floor(x + 0.5)

# --- Honesty score (0-100): grows slowly, falls fast -------------------------------------
PROBLEM_POINTS = {'missing': 5, 'damaged': 7, 'wrong': 4, 'late': 3, 'money': 10, 'noshow': 12}
START_SCORE = 50          # new helpers start at "Im Aufbau" (40-59) and earn trust
REVIEW_BELOW = 40         # Goodwill reviews the helper personally below this


def rate(score: int, streak: int, ok: bool, reasons: list[str], prev_was_problem: bool):
    """Returns (new_score, new_streak, bonus). Same numbers as honesty.js rate()."""
    if ok:
        gain = max(1, js_round((100 - score) * 0.12))
        streak += 1
        bonus = streak % 5 == 0
        if bonus:
            gain += 2
        return min(100, score + gain), streak, bonus
    pts = sum(PROBLEM_POINTS[r] for r in reasons)
    if prev_was_problem:
        pts = js_round(pts * 1.5)
    return max(0, score - min(20, pts)), 0, False


# --- Credits (10 credits = 1 EUR) and money ---------------------------------------------
CENTS_PER_CREDIT = 10
PAYOUT_MIN_CREDITS = 100
WEEK_GOAL, WEEK_BONUS = 5, 50
FEE_RATE = 0.08           # decided 19 Nov 2026: senior pays groceries + helper payout + 8 % fee


def credits_for(n_items: int) -> int:
    """30 credits for one item, +5 per extra item, at most 70 (prototype shows 30-70 by effort)."""
    return min(70, 30 + 5 * max(0, n_items - 1))


def fee_cents(groceries_cents: int) -> int:
    return js_round(groceries_cents * FEE_RATE)


def charge_cents(groceries_cents: int, credits: int) -> int:
    """What the senior pays: groceries + helper payout + 8 % fee on the groceries."""
    return groceries_cents + credits * CENTS_PER_CREDIT + fee_cents(groceries_cents)


# --- Order states ------------------------------------------------------------------------
STATES = ('draft', 'waiting_guardian', 'open', 'accepted', 'shopping', 'receipt_uploaded',
          'delivered', 'confirmed', 'paid', 'cancelled', 'expired', 'disputed')
WIDEN_AFTER_MIN = 30      # unaccepted orders become visible outside their district after this
