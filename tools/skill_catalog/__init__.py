"""Offline skill catalogue. Always validate the source snapshot before handing it to a caller."""


def get_catalog(root=None):
    """Build from this checkout, atomically refresh the local cache and return the verified data."""
    from .pipeline import refresh, ROOT
    from pathlib import Path
    return refresh(Path(root).resolve() if root else ROOT)[0]
