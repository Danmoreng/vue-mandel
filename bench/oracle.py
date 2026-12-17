"""Independent complex decimal recurrence, independent of the WASM kernel."""
import json
import os
from decimal import Decimal as D, getcontext
from pathlib import Path
root = Path(os.getenv("RESULTS", Path(__file__).parent / "results"))
errors = []
for case in json.loads((root / "samples.json").read_text()):
    state = case["s"]
    w, h = state["renderWidth"], state["renderHeight"]
    n = state["maxIterations"]
    x, y, size = map(D, (state["exact"][k] for k in ("x", "y", "s")))
    getcontext().prec = max(80, 60 - 2*size.adjusted())

    def escape(i, j):
        cx = x + (D(i) + D(".5") - D(w)/2)*size/w
        cy = (y + (D(".5") - (D(j)+D(".5"))/h)*size)*h/w
        a = b = D(0)
        for k in range(1, n+1):
            a, b = a*a-b*b+cx, 2*a*b+cy
            if a*a+b*b > 4:
                return k
        return n+1

    raw = []
    for i, j, code in case["samples"]:
        actual = n+1 if code == 0xfffffffe else code
        expected = escape(i, j)
        if expected != actual:
            step = D(".01")
            neighborhood = [escape(i+u, j+v) for u, v in [(step,0),(-step,0),(0,step),(0,-step)]]
            neighborhood.append(expected)
            sensitive = (max(neighborhood)-min(neighborhood)>2 or min(neighborhood)<=n<max(neighborhood))
            bad = abs(expected-actual)>1 or max(expected,actual)>n
            raw.append(dict(pixel=[i,j],gpu=actual,oracle=expected,sensitive=sensitive,fail=bad and not sensitive))
    print(size, w, "raw", len(raw), "classification", sum(max(d["gpu"],d["oracle"])>n for d in raw), "max",max([abs(d["gpu"]-d["oracle"]) for d in raw]+[0]), "stable failures", sum(d["fail"] for d in raw), flush=True)
    errors.append(raw)
(root / "errors.json").write_text(json.dumps(errors,indent=2))
assert not any(d["fail"] for row in errors for d in row)
