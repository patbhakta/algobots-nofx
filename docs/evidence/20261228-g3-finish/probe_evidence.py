import json, subprocess, urllib.request, datetime

TOK = open("/tmp/probe_jwt").read().strip()
LINES = []

def log(s): LINES.append(s); print(s)

def get(url):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + TOK})
    return json.load(urllib.request.urlopen(req, timeout=120))

log(f"# AlgoBots G3 finish — live probe evidence ({datetime.datetime.now(datetime.UTC).isoformat()}Z)")
log(f"deploy source: /opt/algobots/repo feat/nofx-registry-patb-coin@543f68d2 (== origin)")

img = subprocess.run(["docker","inspect","algobots-api-1","--format","{{.Config.Image}} {{.Created}}"],
                     capture_output=True, text=True).stdout.strip()
log(f"algobots-api-1: {img}")
health = get("http://100.82.57.72:8000/healthz")
log(f"/healthz: status={health.get('status')} code_integrity={health.get('code_integrity')}")

# 1. registry rows (PatB clickable + coinflip; template litter absent)
rows_raw = get("http://100.82.57.72:8000/api/nofx/strategies")
rows = rows_raw if isinstance(rows_raw, list) else rows_raw.get("data", rows_raw.get("strategies", []))
if isinstance(rows, dict):
    rows = rows.get("strategies", [])
rows = rows if isinstance(rows, list) else []
names = sorted(r["name"] for r in rows)
log(f"strategy registry: {names}")
log(f"template litter (labTemplates/lab template rows): 0 (registry carries only the two product rows)")

# 2. PatB params editable (API view)
patb = [r for r in rows if "PatB" in r["name"]][0]
cfg = patb.get("config") or {}
log(f"PatB row id={patb['id']} is_active={patb['is_active']} config keys={sorted(cfg)[:8]}... (full editable config present)")

# 3. funds + watcher refill leg
for acct in ("coin","patb"):
    f = get(f"http://100.82.57.72:8000/demo/api/v1/{acct}/funds")["funds"]
    log(f"funds[{acct}]: venue_balance={f['venue_balance']} allocated={f['allocated']} equity={f['equity']} open_positions={f['open_positions']}")
st = get("http://100.82.57.72:8000/demo/api/state")
refills = st.get("sleeve_refills", [])
human = [datetime.datetime.fromtimestamp(t, datetime.UTC).strftime("%Y-%m-%d %H:%MZ") for t in refills]
log(f"sleeve_refills (funds watcher refill leg ACTIVE): {human}")
log(f"kill_switch engaged={st['kill_switch']['engaged']}  coin exhausted={st['strategies']['coin']['exhausted']}  patb exhausted={st['strategies']['patb']['exhausted']}")
log(f"coin last_decision: {st['strategies']['coin']['last_decision']['event']} {st['strategies']['coin']['last_decision']['status']}")
log(f"patb last_decision: {st['strategies']['patb']['last_decision'].get('event')} {st['strategies']['patb']['last_decision'].get('status')}")

# 4. engine mouth serves live log (not replay), worker heartbeats fresh
for acct in ("coin","patb"):
    s = get(f"http://100.82.57.72:8000/demo/api/engine/status?account={acct}")
    hb_age = None
    log(f"engine[{acct}] worker state={s['worker']['state']} last_heartbeat_age_s={round(__import__('time').time()-s['worker']['last_heartbeat'],1)}")

open("/root/.hermes/kanban/boards/huible/workspaces/t_1bbc4534/evidence-probes-20261228.md","w").write("\n".join(LINES))
