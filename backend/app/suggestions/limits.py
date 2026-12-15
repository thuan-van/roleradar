"""Short-term limits on LLM calls, kept in memory.

These stop bursts and overload. They reset on restart and apply to each server process, so the
daily limit per user is kept in PostgreSQL by Next.js (frontend/src/server/bullet-suggestions.ts).
"""

import time
from collections import deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager


class LimitReachedError(Exception):
    """This user has asked too often, or already has a request running."""


class TooBusyError(Exception):
    """Too many requests are running for all users together."""


class RequestLimiter:
    """Used only from the event loop, so it needs no lock."""

    def __init__(
        self,
        *,
        per_minute: int = 3,
        max_running: int = 8,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._per_minute = per_minute
        self._max_running = max_running
        self._clock = clock
        self._recent: dict[str, deque[float]] = {}
        self._running: set[str] = set()

    @contextmanager
    def slot(self, user_id: str) -> Iterator[None]:
        now = self._clock()
        # Forget everyone idle for a minute, so memory doesn't grow with the number of users.
        for user, times in list(self._recent.items()):
            while times and now - times[0] >= 60:
                times.popleft()
            if not times:
                del self._recent[user]

        if user_id in self._running or len(self._recent.get(user_id, ())) >= self._per_minute:
            raise LimitReachedError
        if len(self._running) >= self._max_running:
            raise TooBusyError
        self._recent.setdefault(user_id, deque()).append(now)
        self._running.add(user_id)
        try:
            yield
        finally:
            self._running.discard(user_id)
