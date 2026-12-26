"""SkipTrace Intelligence Engine for the QuickSell CRM. See README.md."""
from .config import data_file

_f = data_file("version.txt")                    # written when the installer is made. Without it this is a copy of the code, which never updates itself
__version__ = _f.read_text(encoding="utf-8").strip() if _f.exists() else "1.0.0"
