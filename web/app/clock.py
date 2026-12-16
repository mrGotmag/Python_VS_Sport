from datetime import datetime, timezone


def dt_to_iso_utc(value):
    """Convert a naive UTC datetime to an ISO string with a Z suffix."""
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def utc_now():
    """Return naive UTC time for compatibility with SQLite."""
    return datetime.now(timezone.utc).replace(tzinfo=None)
