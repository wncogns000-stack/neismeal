const BASE_URL =
  typeof window !== "undefined"
    ? new URL("/api", window.location.origin).toString().replace(/\/$/, "")
    : "http://localhost/api";

export const NEIS_API_KEY = "3aeace82f952472ab2151a44cf0e736b";

export class NeisApiError extends Error {
  constructor(message, code = "API_ERROR") {
    super(message);
    this.name = "NeisApiError";
    this.code = code;
  }
}

function getRows(payload, serviceName) {
  const service = payload?.[serviceName];
  if (!Array.isArray(service)) return [];

  const rowBlock = service.find((block) => Array.isArray(block?.row));
  return rowBlock?.row ?? [];
}

function getResult(payload, serviceName) {
  return (
    payload?.RESULT ??
    payload?.[serviceName]?.find((block) => block?.head)?.head?.find((item) => item?.RESULT)
      ?.RESULT
  );
}

async function request(serviceName, params, fetcher = fetch) {
  const query = new URLSearchParams({
    KEY: NEIS_API_KEY,
    TYPE: "json",
    pIndex: "1",
    pSize: "100",
    ...params,
  });

  let response;
  try {
    response = await fetcher(`${BASE_URL}/${serviceName}?${query.toString()}`);
  } catch {
    throw new NeisApiError("NEIS 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }

  if (!response.ok) {
    throw new NeisApiError(`NEIS API 요청에 실패했습니다. (${response.status})`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new NeisApiError("NEIS API 응답을 읽을 수 없습니다.");
  }

  const result = getResult(payload, serviceName);
  if (result && result.CODE !== "INFO-000" && result.CODE !== "INFO-200") {
    throw new NeisApiError(result.MESSAGE || "NEIS API 요청에 실패했습니다.", result.CODE);
  }

  return getRows(payload, serviceName);
}

export async function searchSchools(officeCode, schoolName, fetcher = fetch) {
  const keyword = schoolName.trim();
  if (!officeCode || !keyword) return [];

  const rows = await request(
    "schoolInfo",
    {
      ATPT_OFCDC_SC_CODE: officeCode,
      SCHUL_NM: keyword,
    },
    fetcher,
  );

  return rows.map((school) => ({
    code: String(school.SD_SCHUL_CODE),
    name: school.SCHUL_NM,
    officeCode: school.ATPT_OFCDC_SC_CODE,
    address: school.ORG_RDNMA ?? "",
    kind: school.SCHUL_KND_SC_NM ?? "",
  }));
}

function toDate(value) {
  if (value instanceof Date) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }

  const [year, month, day] = String(value).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatYmd(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export function getWeekdays(baseDate) {
  const date = toDate(baseDate);
  if (Number.isNaN(date.getTime())) {
    throw new NeisApiError("올바른 조회 기준일을 선택해 주세요.", "INVALID_DATE");
  }

  const day = date.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(date);
  monday.setDate(date.getDate() + mondayOffset);

  return Array.from({ length: 5 }, (_, index) => {
    const weekday = new Date(monday);
    weekday.setDate(monday.getDate() + index);
    return weekday;
  });
}

export function cleanDishName(value = "") {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .split("\n")
    .map((dish) => dish.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export async function getWeeklyMealInfo(
  officeCode,
  schoolCode,
  baseDate,
  fetcher = fetch,
) {
  if (!officeCode || !schoolCode) {
    throw new NeisApiError("먼저 학교를 검색해 선택해 주세요.", "SCHOOL_NOT_SELECTED");
  }

  const weekdays = getWeekdays(baseDate);
  const rowsByDay = await Promise.all(
    weekdays.map((date) =>
      request(
        "mealServiceDietInfo",
        {
          ATPT_OFCDC_SC_CODE: officeCode,
          SD_SCHUL_CODE: schoolCode,
          MLSV_YMD: formatYmd(date),
          MMEAL_SC_CODE: "2",
        },
        fetcher,
      ),
    ),
  );

  return weekdays.map((date, index) => {
    const row = rowsByDay[index][0] ?? null;
    return {
      date: formatYmd(date),
      schoolName: row?.SCHUL_NM ?? "",
      mealName: row?.MMEAL_SC_NM ?? "중식",
      dishes: row ? cleanDishName(row.DDISH_NM) : [],
      calories: row?.CAL_INFO ?? "",
      nutrition: row?.NTR_INFO ?? "",
      raw: row,
    };
  });
}
