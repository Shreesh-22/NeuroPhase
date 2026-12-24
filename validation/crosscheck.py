"""Independent check of the NeuroPhase engine, written from the equations in docs/VALIDATION.md.

Shares no code with the app. Part 1 replays an exported noise-free network and compares
spikes one by one. Part 2 rewires and re-simulates the presets with NumPy's own random
numbers and compares the statistics. Run after `npm run validate`:  python3 validation/crosscheck.py
"""
import json
import pathlib
import numpy as np

HERE = pathlib.Path(__file__).parent


def lif(p, W_E, W_I, lag, V, rng=None):
    """W_E/W_I: dense weights [post, pre]; lag: integer delays [post, pre]. Returns spike steps, ids."""
    N, dt = p["N"], p["dt"]
    R = p["Rm"] * 1e-3
    em, ee, ei, ew = (np.exp(-dt / p[k]) for k in ("tauM", "tauE", "tauI", "tauW"))
    prop = lambda ts, es: R * ts / (p["tauM"] - ts) * (em - es)
    pe, pi, pw = prop(p["tauE"], ee), prop(p["tauI"], ei), prop(p["tauW"], ew)
    Ie, Ii, w = np.zeros(N), np.zeros(N), np.zeros(N)
    until = np.zeros(N, int)
    exc = np.arange(N) < round(N * p["fracE"])
    L = int(lag.max()) + 1
    bufE, bufI = np.zeros((L, N)), np.zeros((L, N))
    ref = round(p["tref"] / dt)
    amp = p["sigma"] * np.sqrt(1 - em**2)
    rows = np.arange(N)
    out_t, out_i = [], []
    for k in range(1, round(p["duration"] / dt) + 1):
        xi = rng.standard_normal(N) if p["sigma"] > 0 else 0.0
        new = p["Vrest"] + (V - p["Vrest"]) * em + R * p["Iext"] * (1 - em) + Ie * pe - Ii * pi - w * pw + amp * xi
        free = k > until
        V = np.where(free, new, V)
        fired = np.flatnonzero(free & (V >= p["Vth"]))
        V[fired] = p["Vreset"]
        until[fired] = k + ref
        for j in fired:
            out_t.append(k); out_i.append(j)
            buf, W = (bufE, W_E) if exc[j] else (bufI, W_I)
            buf[(k + lag[:, j]) % L, rows] += W[:, j]
        w *= ew
        w[fired] += p["b"] * exc[fired]
        Ie = Ie * ee + bufE[k % L]; bufE[k % L] = 0
        Ii = Ii * ei + bufI[k % L]; bufI[k % L] = 0
    return np.array(out_t), np.array(out_i, int)


def wire(p, rng):
    N, NE = p["N"], round(p["N"] * p["fracE"])
    x = rng.normal(size=(N, 3)); x *= (rng.random(N) ** (1 / 3) / np.linalg.norm(x, axis=1))[:, None]
    pos = x * [0.95, 1.05, 1.45]
    side = np.where(np.arange(N) % 2 == 0, -1, 1)
    pos[:, 0] += 1.15 * side
    d = np.linalg.norm(pos[:, None] - pos[None], axis=2)
    pr = 0.12 + 0.88 * np.exp(-d / 0.9)
    np.fill_diagonal(pr, 0)
    A = np.zeros((N, N), bool)
    for j in range(N):
        for a, b in ((0, NE), (NE, N)):
            q = pr[j, a:b]
            A[j, a + rng.choice(b - a, round(p["density"] * (b - a)), replace=False, p=q / q.sum())] = True
    delay = p["delay"] * (0.5 + 0.5 * d / d[A].mean())
    A &= ~((side[:, None] != side[None]) & (rng.random((N, N)) < p["cut"]))
    exc = np.arange(N) < NE
    lag = np.maximum(1, np.round(delay / p["dt"]).astype(int)) * A
    return A * exc * p["JE"], A * ~exc * p["JI"], lag


def stats(p, t, i):
    N, T0 = p["N"], p["transient"]
    t = t * p["dt"]
    keep = t >= T0
    X = np.histogram2d(i[keep], t[keep], bins=[np.arange(N + 1), np.arange(T0, p["duration"] + 1, 5)])[0]
    X = X[X.std(1) > 0]
    C = np.corrcoef(X)
    return keep.sum() / N / ((p["duration"] - T0) / 1000), C[np.triu_indices(len(C), 1)].mean()


ex = json.loads((HERE / "export.json").read_text())
p = ex["params"]
N = p["N"]
W_E, W_I, lag = np.zeros((N, N)), np.zeros((N, N)), np.zeros((N, N), int)
for j in range(N):
    for s in range(ex["ptr"][j], ex["ptr"][j + 1]):
        q = ex["post"][s]
        (W_E if j < ex["NE"] else W_I)[q, j] = p["JE"] if j < ex["NE"] else p["JI"]
        lag[q, j] = max(1, int(np.floor(ex["delay"][s] / p["dt"] + 0.5)))
t, i = lif(p, W_E, W_I, lag, np.array(ex["V0"]))
a = set(zip(t.tolist(), i.tolist()))
b = set(zip(np.round(np.array(ex["spikeT"]) / p["dt"]).astype(int).tolist(), ex["spikeI"]))
result = {"spikes_app": len(b), "spikes_numpy": len(a), "identical": len(a & b)}
print("noise-free replay:", result)

res = json.loads((HERE / "results.json").read_text())
base = {**p, "sigma": 4, "Iext": 140, "duration": 2300}
changes = {"balanced": {}, "hyperexcitable": {"JI": 60}, "suppressed": {"JE": 40, "JI": 300, "Iext": 110}}
result["presets"] = []
for name, c in changes.items():
    q = {**base, **c}
    out = []
    for seed in range(12):
        rng = np.random.default_rng(seed)
        W = wire(q, rng)
        out.append(stats(q, *lif(q, *W, rng.uniform(q["Vreset"], q["Vth"], N), rng)))
    out = np.array(out)
    app = next(x for x in res["presets"] if x["id"] == name)
    row = {"id": name, "rate": [out[:, 0].mean(), out[:, 0].std(ddof=1)], "synchrony": [out[:, 1].mean(), out[:, 1].std(ddof=1)],
           "app_rate": app["rate"]["mean"], "app_synchrony": app["synchrony"]["mean"]}
    result["presets"].append(row)
    print(json.dumps(row))
(HERE / "crosscheck.json").write_text(json.dumps(result, indent=1))
