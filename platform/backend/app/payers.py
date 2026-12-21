"""Payer-specific settings, with Arizona (AHCCCS) Medicaid plans recognised by name.

AHCCCS: initial claims within 6 months of the date of service; clean claim by 12 months;
claim disputes within 12 months of the service date or 60 days after the payment/denial
(AHCCCS Fee-For-Service Provider Billing Manual, Chapter 2; A.R.S. 36-2904). Medicare
redetermination: 120 days from the initial determination. Commercial: 180 days is the common
contract term for appeals.
"""
from __future__ import annotations

import re

AZ_MEDICAID = re.compile(
    r"AHCCCS|ARIZONA HEALTH CARE COST|MERCY CARE|BANNER (UNIVERSITY|UFC)|BUFC|ARIZONA COMPLETE HEALTH|AZ COMPLETE|AZCH|CARE1ST|"
    r"MOLINA COMPLETE CARE|UNITEDHEALTHCARE COMMUNITY PLAN|UHC COMMUNITY|HEALTH CHOICE ARIZONA|HEALTHCHOICE ARIZONA|"
    r"KIDSCARE|AMERICAN INDIAN HEALTH PROGRAM|\bAIHP\b|DDD|COMPREHENSIVE MEDICAL AND DENTAL|\bCMDP\b|ALTCS",
    re.I,
)


def is_ahcccs(payer_name: str) -> bool:
    return bool(AZ_MEDICAID.search(payer_name or ""))


def filing_indicator(fid: str, payer_name: str) -> str:
    """Treat Arizona Medicaid managed-care plans as Medicaid even when the 837 says CI/HM."""
    return "MC" if is_ahcccs(payer_name) else fid


def timely_filing_days(fid: str, payer_name: str, default: dict[str, int]) -> int | None:
    if is_ahcccs(payer_name):
        return 180
    return default.get(fid)


def appeal_window_days(fid: str, payer_name: str) -> int:
    if is_ahcccs(payer_name):
        return 60
    if fid in ("MB", "MA"):
        return 120
    if fid == "MC":
        return 60
    if fid in ("16",):
        return 60
    return 180
