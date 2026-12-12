export interface BusinessHoursDay {
  enabled: boolean;
  start: string;
  end: string;
}

export type BusinessHours = Record<string, BusinessHoursDay>;

interface ZonedClock {
  weekday: number;
  minutes: number;
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function zonedClock(now: Date, timezone: string): ZonedClock {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(now);
    const weekdayLabel = parts.find((part) => part.type === "weekday")?.value;
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const minute = Number(parts.find((part) => part.type === "minute")?.value);
    if (
      weekdayLabel &&
      WEEKDAYS[weekdayLabel] !== undefined &&
      Number.isFinite(hour) &&
      Number.isFinite(minute)
    ) {
      return { weekday: WEEKDAYS[weekdayLabel]!, minutes: hour * 60 + minute };
    }
  } catch {
    // Timezone inválida: usa a hora local do servidor.
  }
  return {
    weekday: now.getDay(),
    minutes: now.getHours() * 60 + now.getMinutes(),
  };
}

function toMinutes(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Indica se o momento está dentro do horário de atendimento configurado.
 * Sem horário ativo considera-se sempre dentro (não bloqueia a IA).
 */
export function isWithinBusinessHours(
  settings: Record<string, unknown> | null | undefined,
  now = new Date(),
): boolean {
  if (!settings?.businessHoursEnabled) return true;
  const hours = settings.businessHours as BusinessHours | undefined;
  if (!hours || Object.keys(hours).length === 0) return true;

  const timezone =
    typeof settings.timezone === "string" && settings.timezone
      ? settings.timezone
      : "Africa/Maputo";
  const clock = zonedClock(now, timezone);
  const day = hours[String(clock.weekday)];
  if (!day?.enabled) return false;

  const start = toMinutes(day.start);
  const end = toMinutes(day.end);
  if (start === null || end === null) return false;
  if (start === end) return true;
  if (end > start) {
    return clock.minutes >= start && clock.minutes < end;
  }
  // Horário que atravessa a meia-noite (ex.: 22:00–02:00).
  return clock.minutes >= start || clock.minutes < end;
}
