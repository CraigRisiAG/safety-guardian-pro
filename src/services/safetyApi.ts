import { Drill, Incident, SafetyCheckIn } from '@/types/safety';
import { CustomBuilding } from '@/types/admin';

type AuthFetch = (url: string, options?: RequestInit & { headers?: Record<string, string> }) => Promise<unknown>;

interface ApiListResponse<T> {
  data?: T[];
}

interface ApiSingleResponse<T> {
  data?: T;
}

interface ApiIncident {
  id: number | string;
  title: string;
  description?: string | null;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'investigating' | 'resolved' | 'closed' | 'in_progress';
  occurred_at?: string;
  reporter_first_name?: string | null;
  reporter_last_name?: string | null;
}

interface ApiDrill {
  id: number | string;
  drill_type: string;
  status: 'scheduled' | 'active' | 'completed' | 'cancelled';
  start_time?: string | null;
  end_time?: string | null;
}

interface ApiCheckIn {
  id: number | string;
  drill_id: number | string;
  user_id: number | string;
  status: 'safe' | 'needs-assistance' | 'pending' | 'unreachable';
  checked_in_at?: string | null;
  location?: string | null;
  notes?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

const mapIncidentStatus = (status: ApiIncident['status']): Incident['status'] => {
  if (status === 'investigating' || status === 'in_progress') {
    return 'in_progress';
  }

  if (status === 'resolved' || status === 'closed') {
    return 'closed';
  }

  return 'open';
};

const getDefaultLocation = (buildings: CustomBuilding[]) => {
  const firstBuilding = buildings[0];
  const firstFloor = firstBuilding?.floors[0];
  const firstArea = firstFloor?.areas[0];

  return {
    buildingId: firstBuilding?.id ?? 'building-1',
    floorId: firstFloor?.id ?? 'floor-1',
    areaId: firstArea?.id ?? 'area-1',
  };
};

const toDateSafe = (value?: string | null): Date | undefined => {
  if (!value) {
    return undefined;
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

export const isApiSafetyModeEnabled = () => {
  return Boolean(import.meta.env.VITE_API_URL?.trim());
};

export const fetchIncidentsFromApi = async (authFetch: AuthFetch, buildings: CustomBuilding[]): Promise<Incident[]> => {
  const response = (await authFetch('/api/v1/incidents?limit=200')) as ApiListResponse<ApiIncident>;
  const rows = Array.isArray(response.data) ? response.data : [];
  const fallbackLocation = getDefaultLocation(buildings);

  return rows.map((row) => {
    const reportedAt = toDateSafe(row.occurred_at) ?? new Date();
    const reporterName = [row.reporter_first_name ?? '', row.reporter_last_name ?? '']
      .join(' ')
      .trim();
    const status = mapIncidentStatus(row.status);

    return {
      id: `incident-${row.id}`,
      title: row.title,
      description: row.description ?? '',
      severity: row.severity,
      status,
      location: fallbackLocation,
      reportedBy: reporterName.length > 0 ? reporterName : 'Safety Officer',
      reportedAt,
      statusDates: {
        openAt: reportedAt,
        inProgressAt: status === 'in_progress' || status === 'closed' ? reportedAt : undefined,
        closedAt: status === 'closed' ? reportedAt : undefined,
      },
    };
  });
};

export const createIncidentInApi = async (
  authFetch: AuthFetch,
  payload: {
    title: string;
    description: string;
    severity: Incident['severity'];
    location: Incident['location'];
  },
): Promise<void> => {
  await authFetch('/api/v1/incidents', {
    method: 'POST',
    body: JSON.stringify({
      title: payload.title,
      description: payload.description,
      severity: payload.severity,
      location: `${payload.location.buildingId}/${payload.location.floorId}/${payload.location.areaId}`,
    }),
  });
};

export const updateIncidentInApi = async (
  authFetch: AuthFetch,
  incidentId: string,
  payload: {
    title: string;
    description: string;
    severity: Incident['severity'];
    status: Incident['status'];
  },
) => {
  const normalizedIncidentId = incidentId.replace(/^incident-/, '');
  const statusMap: Record<Incident['status'], 'open' | 'investigating' | 'resolved' | 'closed'> = {
    open: 'open',
    in_progress: 'investigating',
    closed: 'closed',
  };

  await authFetch(`/api/v1/incidents/${encodeURIComponent(normalizedIncidentId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      title: payload.title,
      description: payload.description,
      severity: payload.severity,
      status: statusMap[payload.status],
    }),
  });
};

export const deleteIncidentInApi = async (authFetch: AuthFetch, incidentId: string) => {
  const normalizedIncidentId = incidentId.replace(/^incident-/, '');
  await authFetch(`/api/v1/incidents/${encodeURIComponent(normalizedIncidentId)}`, {
    method: 'DELETE',
  });
};

export const fetchDrillsFromApi = async (authFetch: AuthFetch, buildings: CustomBuilding[]): Promise<Drill[]> => {
  const response = (await authFetch('/api/v1/drills?limit=200')) as ApiListResponse<ApiDrill>;
  const rows = Array.isArray(response.data) ? response.data : [];
  const defaultLocation = getDefaultLocation(buildings);

  return rows.map((row) => ({
    id: `drill-${row.id}`,
    type: row.drill_type as Drill['type'],
    status: row.status,
    location: {
      buildingId: defaultLocation.buildingId,
      buildingIds: [defaultLocation.buildingId],
      floorIds: [defaultLocation.floorId],
      areaIds: [defaultLocation.areaId],
    },
    startedAt: toDateSafe(row.start_time),
    completedAt: toDateSafe(row.end_time),
    initiatedBy: 'Safety Officer',
  }));
};

export const createDrillInApi = async (
  authFetch: AuthFetch,
  payload: {
    type: Drill['type'];
    status: 'scheduled' | 'active';
    startTime?: Date;
    operationLabel: string;
  },
): Promise<void> => {
  await authFetch('/api/v1/drills', {
    method: 'POST',
    body: JSON.stringify({
      drillType: payload.type,
      drillName: payload.operationLabel,
      status: payload.status,
      startTime: payload.startTime?.toISOString(),
    }),
  });
};

export const updateDrillStatusInApi = async (
  authFetch: AuthFetch,
  drillId: string,
  status: 'completed' | 'cancelled',
) => {
  const normalizedDrillId = drillId.replace(/^drill-/, '');
  await authFetch(`/api/v1/drills/${encodeURIComponent(normalizedDrillId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
};

export const fetchCheckInsForDrillFromApi = async (
  authFetch: AuthFetch,
  drillId: string,
  buildings: CustomBuilding[],
): Promise<SafetyCheckIn[]> => {
  const normalizedDrillId = drillId.replace(/^drill-/, '');
  const response = (await authFetch(`/api/v1/checkins?drillId=${encodeURIComponent(normalizedDrillId)}&limit=200`)) as ApiListResponse<ApiCheckIn>;
  const rows = Array.isArray(response.data) ? response.data : [];
  const defaultLocation = getDefaultLocation(buildings);

  return rows.map((row) => ({
    id: `checkin-${row.id}`,
    drillId: `drill-${row.drill_id}`,
    personName: `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() || 'Team Member',
    personnelId: String(row.user_id),
    status: row.status === 'unreachable' ? 'pending' : row.status,
    location: defaultLocation,
    checkedInAt: toDateSafe(row.checked_in_at),
    notes: row.notes ?? undefined,
  }));
};

export const upsertCheckInInApi = async (
  authFetch: AuthFetch,
  payload: {
    drillId: string;
    userId?: string;
    status: 'safe' | 'needs-assistance' | 'pending';
    notes?: string;
    location?: string;
  },
) => {
  await authFetch('/api/v1/checkins', {
    method: 'POST',
    body: JSON.stringify({
      drillId: Number(payload.drillId.replace(/^drill-/, '')) || payload.drillId,
      userId: payload.userId ? Number(payload.userId) || payload.userId : undefined,
      status: payload.status,
      notes: payload.notes,
      location: payload.location,
      source: 'web',
    }),
  });
};
