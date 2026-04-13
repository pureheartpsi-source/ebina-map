from __future__ import annotations

import argparse
import json
import re
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


SUBDOMAIN = "b578b508"
VIEW_CODE = "0000043273c1682f7ea36822bd797a327ce65e77505c8121579146eb5c33bb6a"
SOURCE_URL = f"https://{SUBDOMAIN}.viewer.kintoneapp.com/public/{VIEW_CODE}"
VIEWER_BASE = f"https://{SUBDOMAIN}.viewer.kintoneapp.com"
RECORDS_ENDPOINT = f"{VIEWER_BASE}/internal/public/api/view/{VIEW_CODE}/records"
ADDRESS_SEARCH_ENDPOINT = "https://msearch.gsi.go.jp/address-search/AddressSearch"
DEFAULT_HEADERS = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "User-Agent": "ebina-map-builder/1.0",
}


def request_json(url: str, *, method: str = "GET", data: dict[str, Any] | None = None) -> Any:
    payload = None if data is None else json.dumps(data, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=payload, headers=DEFAULT_HEADERS, method=method)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def get_access_token() -> str:
    request_order = request_json(
        f"{VIEWER_BASE}/wr-api/assign_request_order",
        method="POST",
        data={"subdomain": SUBDOMAIN, "code": VIEW_CODE},
    )
    request_id = request_order["requestId"]

    for _ in range(20):
        try:
            request_json(
                f"{VIEWER_BASE}/wr-api/request_order"
                f"?requestId={request_id}&subdomain={SUBDOMAIN}&code={VIEW_CODE}"
            )
            break
        except Exception:
            time.sleep(0.2)

    token_response = request_json(
        f"{VIEWER_BASE}/wr-api/generate_token",
        method="POST",
        data={"requestId": request_id, "subdomain": SUBDOMAIN, "code": VIEW_CODE},
    )
    return token_response["token"]


def fetch_all_records(view_access_token: str) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    after = 0

    while True:
        query = {
            "_viewAccessToken": view_access_token,
            "_viewRef": "",
        }
        if after:
            query["after"] = str(after)

        url = f"{RECORDS_ENDPOINT}?{urllib.parse.urlencode(query)}"
        payload = request_json(url)
        records.extend(payload.get("records", []))

        if not payload.get("hasNextPage"):
            break

        after = int(payload["endCursor"])

    return records


def clean_text(value: str | None) -> str:
    if value is None:
        return ""
    text = str(value).replace("\u3000", " ").strip()
    return re.sub(r"\s+", " ", text)


def field_value(record: dict[str, Any], key: str) -> str:
    field = record.get(key)
    if isinstance(field, dict):
        return clean_text(field.get("value", ""))
    return clean_text(field)


def parse_area(display_label: str) -> str:
    if "／" in display_label:
        return clean_text(display_label.split("／", 1)[0])
    return ""


def normalize_address(address: str, phone: str) -> str:
    cleaned = clean_text(address)
    phone_digits = re.sub(r"\D", "", phone)

    if phone_digits:
        for prefix_length in (4, 3):
            prefix = phone_digits[:prefix_length]
            if (
                prefix
                and cleaned.endswith(prefix)
                and re.search(r"\d+-\d+-\d+$", cleaned[: -prefix_length])
            ):
                cleaned = cleaned[: -prefix_length]
                break

    return cleaned


def address_variants(address: str) -> list[str]:
    cleaned = clean_text(address)
    if not cleaned:
        return []

    variants: list[str] = []
    if cleaned.startswith("神奈川県"):
        variants.append(cleaned)
    elif cleaned.startswith("海老名市"):
        variants.append(f"神奈川県{cleaned}")
    elif re.match(r"^[^\d]{1,12}(市|区|町|村)", cleaned):
        variants.append(f"神奈川県{cleaned}")
    else:
        variants.append(f"神奈川県海老名市{cleaned}")

    variants.append(cleaned)

    deduped: list[str] = []
    for candidate in variants:
        if candidate not in deduped:
            deduped.append(candidate)
    return deduped


def geocode_address(
    address: str,
    cache: dict[str, dict[str, Any]],
    *,
    sleep_seconds: float,
    skip_geocode: bool,
) -> dict[str, Any]:
    cleaned = clean_text(address)
    if not cleaned:
        return {"lat": None, "lng": None, "matchedAddress": "", "query": ""}

    if cleaned in cache:
        return cache[cleaned]

    if skip_geocode:
        result = {"lat": None, "lng": None, "matchedAddress": "", "query": ""}
        cache[cleaned] = result
        return result

    result = {"lat": None, "lng": None, "matchedAddress": "", "query": ""}
    for query in address_variants(cleaned):
        encoded_query = urllib.parse.urlencode({"q": query})
        url = f"{ADDRESS_SEARCH_ENDPOINT}?{encoded_query}"
        features = request_json(url)
        time.sleep(sleep_seconds)
        if features:
            coordinates = features[0]["geometry"]["coordinates"]
            result = {
                "lat": coordinates[1],
                "lng": coordinates[0],
                "matchedAddress": clean_text(features[0]["properties"].get("title", "")),
                "query": query,
            }
            break

    cache[cleaned] = result
    return result


def normalize_store(
    raw_record: dict[str, Any],
    geocode: dict[str, Any],
) -> dict[str, Any]:
    display_label = field_value(raw_record, "表示項目")
    ticket_type = field_value(raw_record, "使用可能な券種")
    phone = field_value(raw_record, "店舗電話番号")
    address = normalize_address(field_value(raw_record, "店舗所在地住所"), phone)

    if "個店" in ticket_type and "共通" in ticket_type:
        ticket_key = "both"
    elif "共通" in ticket_type:
        ticket_key = "common"
    elif "個店" in ticket_type:
        ticket_key = "local"
    else:
        ticket_key = "other"

    return {
        "id": field_value(raw_record, "$id"),
        "recordCode": field_value(raw_record, "__kviewer_record_code__"),
        "displayLabel": display_label,
        "area": parse_area(display_label),
        "name": field_value(raw_record, "店舗名"),
        "address": address,
        "building": field_value(raw_record, "建物名"),
        "phone": phone,
        "category": field_value(raw_record, "業種"),
        "ticketType": ticket_type,
        "ticketKey": ticket_key,
        "location": {
            "lat": geocode["lat"],
            "lng": geocode["lng"],
            "matchedAddress": geocode["matchedAddress"],
            "query": geocode["query"],
        },
    }


def load_cache(cache_path: Path) -> dict[str, dict[str, Any]]:
    if not cache_path.exists():
        return {}

    try:
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
        return payload.get("results", {})
    except json.JSONDecodeError:
        return {}


def save_cache(cache_path: Path, cache: dict[str, dict[str, Any]]) -> None:
    payload = {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "results": cache,
    }
    cache_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def build_payload(stores: list[dict[str, Any]]) -> dict[str, Any]:
    categories = sorted({store["category"] for store in stores if store["category"]})
    areas = sorted({store["area"] for store in stores if store["area"]})
    ticket_types = sorted({store["ticketType"] for store in stores if store["ticketType"]})
    ticket_counts = Counter(store["ticketKey"] for store in stores)
    geocoded_count = sum(1 for store in stores if store["location"]["lat"] is not None)

    return {
        "meta": {
            "title": "生活応援！元気いっぱい!!えび～にゃ商品券 取扱店舗マップ",
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "sourceUrl": SOURCE_URL,
            "sourceCount": len(stores),
            "geocodedCount": geocoded_count,
            "missingLocationCount": len(stores) - geocoded_count,
            "filters": {
                "ticketTypes": ticket_types,
                "categories": categories,
                "areas": areas,
            },
            "ticketCounts": ticket_counts,
            "map": {
                "center": {"lat": 35.4464, "lng": 139.3903},
                "zoom": 13,
            },
        },
        "stores": stores,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build store data for the Ebina coupon map.")
    parser.add_argument("--sleep", type=float, default=0.25, help="Delay between geocoding requests.")
    parser.add_argument("--skip-geocode", action="store_true", help="Skip geocoding and reuse cache only.")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parents[1]
    data_dir = project_root / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    cache_path = data_dir / "geocode-cache.json"
    json_path = data_dir / "stores.json"
    js_path = data_dir / "stores.js"

    cache = load_cache(cache_path)
    token = get_access_token()
    raw_records = fetch_all_records(token)

    stores: list[dict[str, Any]] = []
    for index, raw_record in enumerate(raw_records, start=1):
        phone = field_value(raw_record, "店舗電話番号")
        address = normalize_address(field_value(raw_record, "店舗所在地住所"), phone)
        geocode = geocode_address(
            address,
            cache,
            sleep_seconds=args.sleep,
            skip_geocode=args.skip_geocode,
        )
        stores.append(normalize_store(raw_record, geocode))

        if index % 50 == 0:
            print(f"processed {index}/{len(raw_records)} records")

    payload = build_payload(stores)
    save_cache(cache_path, cache)

    json_text = json.dumps(payload, ensure_ascii=False, indent=2)
    json_path.write_text(json_text, encoding="utf-8")
    js_path.write_text(f"window.EBINA_STORE_DATA = {json_text};\n", encoding="utf-8")

    print(
        json.dumps(
            {
                "records": payload["meta"]["sourceCount"],
                "geocoded": payload["meta"]["geocodedCount"],
                "missing": payload["meta"]["missingLocationCount"],
                "json": str(json_path),
                "js": str(js_path),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
