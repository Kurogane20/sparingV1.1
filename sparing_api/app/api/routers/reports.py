from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import SiteScope, get_site_scope
from app.api.routers.stats import READINGS_PER_SITE_PER_HOUR
from app.core.db import get_db
from app.models.models import Site
from app.utils.local_day import DEFAULT_SITE_TIMEZONE, local_day_bounds, site_utc_offset
from app.utils.period_analysis import analyse_period
from app.utils.period_report import LONG_GAP, add_causes, load_episodes, load_gaps
from app.utils.time import as_utc

router = APIRouter()

MAX_REPORT_DAYS = 92
WATER_FIELDS = ("ph", "tss", "cod", "nh3n", "temp", "debit")


@router.get("/generate")
async def generate_report(
    site_uid: str,
    period_from: date = Query(..., description="YYYY-MM-DD"),
    period_to: date = Query(..., description="YYYY-MM-DD, included"),
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    """The wastewater report of one site over whole calendar days on its own clock:
    figures per parameter and per local hour, how complete they are, the silences
    with their cause, and the episodes outside the limits. The page judges the days."""
    site = (await db.execute(select(Site).where(Site.uid == site_uid))).scalar_one_or_none()
    if not site:
        raise HTTPException(404, "Site not found")
    scope.check(site.id)
    if period_from > period_to:
        raise HTTPException(400, "period_from must not be after period_to")
    if (period_to - period_from).days >= MAX_REPORT_DAYS:
        raise HTTPException(400, f"Periode paling lama {MAX_REPORT_DAYS} hari")
    since, end = local_day_bounds(period_from, period_to, site.timezone)
    now = datetime.now(timezone.utc)
    if since >= now:
        raise HTTPException(400, "Periode ini belum dimulai")
    until = min(end, now)

    analysis = await analyse_period(db, site, since, until, end - since,
                                    site_utc_offset(site.timezone, since), only=WATER_FIELDS)
    delivery, gaps = await load_gaps(db, site, since, until, now)
    long_gaps = [gap for gap in gaps if (gap["to"] or now) - (gap["from"] or since) >= LONG_GAP]
    short = [gap["missing"] for gap in gaps if gap not in long_gaps]
    await add_causes(db, site, long_gaps, now)
    return {
        "site": {"uid": site.uid, "name": site.name, "company_name": site.company_name,
                 "timezone": site.timezone or DEFAULT_SITE_TIMEZONE},
        "date_from": since,
        "date_to": until,
        "due_from": min(max(since, as_utc(site.created_at)), until),
        "expected_per_hour": READINGS_PER_SITE_PER_HOUR,
        "generated_at": now,
        "delivery": {"missing": delivery.missing + delivery.late, "waiting": delivery.waiting,
                     "marked": delivery.marked, "pct": delivery.pct},
        "gaps": long_gaps,
        "short_gaps": {"count": len(short), "missing": sum(short)},
        "episodes": await load_episodes(db, site, WATER_FIELDS, since, until),
        **analysis,
    }
