"""CLI `python -m gos`: cada comando es una etapa idempotente del pipeline."""
from __future__ import annotations

import argparse
import json
import sys

from gos import config
from gos.brands import BrandError, list_brands, load_brand


def _print(obj) -> None:
    print(json.dumps(obj, indent=2, ensure_ascii=False) if not isinstance(obj, str) else obj)


def cmd_new(a):
    from gos.state import Item
    load_brand(a.brand)
    item = Item.create(a.brand, a.topic, a.pillar, a.notes or "", force=a.force)
    _print({"id": item.id, "state": item.state, "next": f"python -m gos script {item.id} --prompt"})


def cmd_script(a):
    from gos import script as s
    from gos.state import Item
    item = Item(a.id)
    if a.prompt:
        _print(s.build_prompt(item))
        return
    report = s.register_draft(item)
    _print(report)
    if report["ok"]:
        print(f"\nGuion listo para revisar: {item.path('script.md')}\n"
              f"Aprobá con: python -m gos approve {item.id} --by <tu nombre>")
    else:
        sys.exit(2)


def cmd_approve(a):
    from gos import script as s
    from gos.state import Item
    item = Item(a.id)
    if a.reject:
        s.reject(item, a.by, a.reject)
        _print({"id": item.id, "state": item.state})
    else:
        h = s.approve(item, a.by)
        _print({"id": item.id, "state": item.state, "approved_hash": h[:12]})


def cmd_voice(a):
    from gos.state import Item
    from gos.voice.engine import generate
    if a.import_audio:
        from gos.voice.engine import import_audio
        _print(import_audio(Item(a.id), a.import_audio, a.billed, a.words))
        return
    _print(generate(Item(a.id), a.provider, dry_run=a.dry_run))


def cmd_images(a):
    from gos.images.select import auto_select
    from gos.state import Item
    _print(auto_select(Item(a.id), a.scene, overwrite=a.overwrite))


def cmd_assets(a):
    from gos.state import Item
    from gos.video.assets import prepare
    _print(prepare(Item(a.id)))


def cmd_render(a):
    from gos.state import Item
    from gos.video.render import render
    _print(render(Item(a.id)))


def cmd_qa(a):
    from gos.qa import run_qa
    from gos.state import Item
    r = run_qa(Item(a.id))
    _print({k: r[k] for k in ("passed", "publishable", "duration", "loudness")})
    _print([c for c in r["checks"] if not c["ok"]])
    if not r["passed"]:
        sys.exit(3)


def cmd_copy(a):
    from gos.copywriter import build_caption
    from gos.state import Item
    _print(build_caption(Item(a.id)))


def cmd_produce(a):
    """Desde un guion aprobado: voz > assets > render > QA > caption."""
    from gos.copywriter import build_caption
    from gos.qa import run_qa
    from gos.state import Item
    from gos.video.assets import prepare
    from gos.video.render import render
    from gos.voice.engine import generate
    item = Item(a.id)
    _print({"voice": generate(item, a.provider)})
    _print({"assets": prepare(Item(a.id))})
    _print({"render": render(Item(a.id))})
    r = run_qa(Item(a.id))
    _print({"qa": {k: r[k] for k in ("passed", "publishable", "duration")}})
    if r["passed"]:
        build_caption(Item(a.id))
    _print({"state": Item(a.id).state})


def cmd_core_worker(a):
    from gos.core_worker import run
    n = run(once=a.once, interval=a.interval)
    _print({"processed": n})


def cmd_status(a):
    from gos.state import Item, list_items
    if a.id:
        _print(Item(a.id).data)
        return
    for d in list_items(a.brand):
        print(f"{d['state']:<17} {d['id']}")


def cmd_usage(a):
    from gos.voice.engine import month_usage
    out = {"month_used_chars": month_usage("elevenlabs"),
           "month_limit": config.env_int("ELEVENLABS_MONTHLY_CHAR_LIMIT", 25000)}
    if a.remote:
        from gos.voice.providers import ElevenLabsProvider
        out["elevenlabs_subscription"] = ElevenLabsProvider().subscription()
    _print(out)


def cmd_brands(a):
    for slug in list_brands():
        b = load_brand(slug)
        print(f"{slug:<16} {b['name']:<22} pilares: {', '.join(p['id'] for p in b['pillars'])}")


def cmd_approve_publish(a):
    from gos.state import Item
    if a.by.strip().lower() in {"system", "claude", "auto", ""}:
        raise SystemExit("La aprobación para publicar tiene que ser de una persona.")
    it = Item(a.id)
    it.require("READY_FOR_REVIEW")
    it.transition("PUBLISH_APPROVED", by=a.by, note="aprobado para publicar")
    _print({"id": it.id, "state": it.state})


def cmd_schedule(a):
    from datetime import date
    from gos.publish import calendar
    if not (a.start or a.dates):
        raise SystemExit("Indicá --start o --dates.")
    dates = [date.fromisoformat(d) for d in a.dates.split(",")] if a.dates else None
    cal = calendar.schedule(a.brand, a.ids, date.fromisoformat(a.start or (a.dates or "").split(",")[0]), a.at,
                            a.every, tuple(a.platform or calendar.PLATFORMS), mode=a.mode, dates=dates)
    _print(cal)


def cmd_carousel_import(a):
    import shutil
    from pathlib import Path
    from gos.state import Item
    src = Path(a.slides)
    slides = sorted(p for p in src.glob("slide-*") if p.suffix.lower() in (".png", ".jpg", ".jpeg"))
    if not 2 <= len(slides) <= 10:
        raise SystemExit(f"Un carrusel lleva de 2 a 10 slides (encontré {len(slides)} en {src}).")
    it = Item.create(a.brand, a.topic, a.pillar, date=a.date)
    it.path("slides").mkdir()
    for p in slides:
        shutil.copy2(p, it.path("slides", p.name))
    it.path("caption.txt").write_text(Path(a.caption).read_text(encoding="utf-8").strip() + "\n", encoding="utf-8")
    it.data["kind"] = "carousel"
    it.transition("READY_FOR_REVIEW", note=f"carrusel importado ({len(slides)} slides)")
    _print({"id": it.id, "state": it.state, "slides": len(slides)})


def cmd_calendar(a):
    from gos.publish import calendar
    from gos.state import Item
    for s in calendar.load(a.brand)["slots"]:
        done = ", ".join(s.get("done") or {}) or "-"
        print(f"{s['when']}  {Item(s['id']).state:<17} {s['mode']:<5} {','.join(s['platforms']):<17} hecho: {done:<17} {s['id']}")


def cmd_publish(a):
    from gos.publish.runner import publish_item
    from gos.state import Item
    _print(publish_item(Item(a.id), a.platform, a.mode, dry_run=not a.go))


def cmd_publish_due(a):
    from gos.publish.runner import run_due
    _print(run_due(a.brand, dry_run=not a.go))


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="gos", description="Growth Operating System · Content Factory")
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="crear pieza desde un tema")
    n.add_argument("--brand", required=True)
    n.add_argument("--topic", required=True)
    n.add_argument("--pillar")
    n.add_argument("--notes")
    n.add_argument("--force", action="store_true", help="permitir tema repetido")
    n.set_defaults(fn=cmd_new)
    s = sub.add_parser("script", help="--prompt para Claude Code; sin flags valida script.json")
    s.add_argument("id")
    s.add_argument("--prompt", action="store_true")
    s.add_argument("--check", action="store_true")
    s.set_defaults(fn=cmd_script)
    ap = sub.add_parser("approve", help="aprobación humana del guion")
    ap.add_argument("id")
    ap.add_argument("--by", required=True)
    ap.add_argument("--reject", metavar="MOTIVO")
    ap.set_defaults(fn=cmd_approve)
    v = sub.add_parser("voice", help="generar narración (requiere guion aprobado)")
    v.add_argument("id")
    v.add_argument("--provider", choices=["offline", "elevenlabs"])
    v.add_argument("--dry-run", action="store_true", help="sólo estima consumo y verifica topes")
    v.add_argument("--import-audio", metavar="MP3", help="importar una narración generada fuera (conector ElevenLabs)")
    v.add_argument("--billed", type=int, default=None, help="créditos cobrados por esa narración")
    v.add_argument("--words", help="JSON de palabras con tiempos (transcripción Scribe) para subtítulos exactos")
    v.set_defaults(fn=cmd_voice)
    for name, fn, hlp in (("assets", cmd_assets, "preparar visuales y licencias"),
                          ("render", cmd_render, "renderizar MP4 9:16"), ("qa", cmd_qa, "control de calidad"),
                          ("copy", cmd_copy, "caption final")):
        x = sub.add_parser(name, help=hlp)
        x.add_argument("id")
        x.set_defaults(fn=fn)
    im = sub.add_parser("images", help="buscar y elegir imágenes con licencia para las escenas 'image'")
    im.add_argument("id")
    im.add_argument("--scene", type=int, action="append")
    im.add_argument("--overwrite", action="store_true")
    im.set_defaults(fn=cmd_images)
    pr = sub.add_parser("produce", help="voz > assets > render > QA > caption")
    pr.add_argument("id")
    pr.add_argument("--provider", choices=["offline", "elevenlabs"])
    pr.set_defaults(fn=cmd_produce)
    st = sub.add_parser("status", help="estado de una pieza o listado")
    st.add_argument("id", nargs="?")
    st.add_argument("--brand")
    st.set_defaults(fn=cmd_status)
    u = sub.add_parser("usage", help="consumo de voz del mes")
    u.add_argument("--remote", action="store_true", help="consultar la suscripción en ElevenLabs")
    u.set_defaults(fn=cmd_usage)
    apb = sub.add_parser("approve-publish", help="aprobación humana para publicar (después de revisar el video)")
    apb.add_argument("id")
    apb.add_argument("--by", required=True)
    apb.set_defaults(fn=cmd_approve_publish)
    sc = sub.add_parser("schedule", help="programar piezas en el calendario (una por día por defecto)")
    sc.add_argument("--brand", required=True)
    sc.add_argument("--start", help="AAAA-MM-DD (una pieza por día desde acá)")
    sc.add_argument("--dates", help="fechas exactas separadas por coma, una por pieza: 2026-12-14,2026-12-16")
    sc.add_argument("--mode", default="test", choices=["test", "live"],
                    help="live = público (necesita GOS_PUBLISH_ALLOW_LIVE=yes); los carruseles sólo salen en live")
    sc.add_argument("--at", default="19:00", help="hora local HH:MM")
    sc.add_argument("--every", type=int, default=1, help="cada cuántos días")
    sc.add_argument("--platform", action="append", choices=["instagram", "tiktok"])
    sc.add_argument("ids", nargs="+")
    sc.set_defaults(fn=cmd_schedule)
    ci = sub.add_parser("carousel-import", help="crear una pieza de carrusel a partir de slides ya diseñadas")
    ci.add_argument("--brand", required=True)
    ci.add_argument("--topic", required=True)
    ci.add_argument("--pillar")
    ci.add_argument("--slides", required=True, help="carpeta con slide-01.png, slide-02.png, ...")
    ci.add_argument("--caption", required=True, help="archivo de texto con el caption")
    ci.add_argument("--date", help="AAAAMMDD para el id (por defecto hoy)")
    ci.set_defaults(fn=cmd_carousel_import)
    ca = sub.add_parser("calendar", help="ver el calendario de publicación")
    ca.add_argument("--brand", required=True)
    ca.set_defaults(fn=cmd_calendar)
    pu = sub.add_parser("publish", help="publicar una pieza (por defecto simula; --go publica en modo prueba)")
    pu.add_argument("id")
    pu.add_argument("--platform", required=True, choices=["instagram", "tiktok"])
    pu.add_argument("--mode", default="test", choices=["test", "live"])
    pu.add_argument("--go", action="store_true", help="publicar de verdad (si no, sólo simula)")
    pu.set_defaults(fn=cmd_publish)
    pd = sub.add_parser("publish-due", help="publicar lo que venció en el calendario (para cron)")
    pd.add_argument("--brand", required=True)
    pd.add_argument("--go", action="store_true")
    pd.set_defaults(fn=cmd_publish_due)
    cw = sub.add_parser("core-worker", help="producir los guiones aprobados en el panel del Core")
    cw.add_argument("--once", action="store_true", help="procesar a lo sumo un trabajo y salir")
    cw.add_argument("--interval", type=int, default=60, help="segundos entre consultas cuando no hay trabajo")
    cw.set_defaults(fn=cmd_core_worker)
    b = sub.add_parser("brands", help="listar marcas")
    b.set_defaults(fn=cmd_brands)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        args.fn(args)
    except (BrandError, Exception) as exc:  # noqa: BLE001 - mensajes claros en la CLI
        from gos.state import StateError
        from gos.voice.providers import VoiceError
        from gos.publish.instagram import PublishError
        if isinstance(exc, (BrandError, StateError, VoiceError, PublishError)):
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1
        raise
    return 0
