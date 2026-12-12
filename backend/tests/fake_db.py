"""A tiny in-memory stand-in for a SQLAlchemy Session, enough for the
queries the reflection and notes code makes: query(Model or columns),
filter(a == b, a != b, a.isnot(None)), order_by, first, all, add, commit,
refresh, delete. Rows are plain model objects."""
import operator
import uuid
from datetime import datetime

from sqlalchemy.orm.attributes import InstrumentedAttribute
from sqlalchemy.sql import operators as ops

_OPS = {ops.eq: operator.eq, ops.ne: operator.ne,
        ops.is_not: lambda a, b: a is not b, ops.is_: lambda a, b: a is b}


def _value(side):
    return getattr(side, "value", None)  # a bound parameter, or NULL -> None


class FakeQuery:
    def __init__(self, rows, columns):
        self.rows, self.columns = rows, columns

    def filter(self, *conds):
        rows = self.rows
        for c in conds:
            key, fn, want = c.left.key, _OPS[c.operator], _value(c.right)
            rows = [r for r in rows if fn(getattr(r, key), want)]
        return FakeQuery(rows, self.columns)

    def order_by(self, *args):
        rows = list(self.rows)
        for a in reversed(args):
            key = getattr(getattr(a, "element", a), "key")
            rows.sort(key=lambda r: getattr(r, key) or datetime.min)
        return FakeQuery(rows, self.columns)

    def _shape(self, r):
        return tuple(getattr(r, k) for k in self.columns) if self.columns else r

    def all(self):
        return [self._shape(r) for r in self.rows]

    def first(self):
        return self._shape(self.rows[0]) if self.rows else None


class FakeDB:
    def __init__(self, *rows):
        self.rows = list(rows)

    def query(self, *entities):
        first = entities[0]
        if isinstance(first, InstrumentedAttribute):
            model, columns = first.class_, [e.key for e in entities]
        else:
            model, columns = first, None
        return FakeQuery([r for r in self.rows if isinstance(r, model)], columns)

    def add(self, row):
        if getattr(row, "id", None) is None:
            row.id = str(uuid.uuid4())
        if hasattr(row, "created_at") and row.created_at is None:
            row.created_at = datetime.utcnow()
        self.rows.append(row)

    def delete(self, row):
        self.rows.remove(row)

    def commit(self):
        pass

    def refresh(self, row):
        pass
