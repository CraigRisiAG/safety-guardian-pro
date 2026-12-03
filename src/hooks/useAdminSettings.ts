import { useState, useEffect, useCallback, useRef } from 'react';
import {
  AdminSettings,
  ALL_WORK_DAYS,
  BrandingSettings,
  CustomBuilding,
  ComplianceScoringSettings,
  DEFAULT_BRANDING_SETTINGS,
  DEFAULT_COMPLIANCE_SCORING_SETTINGS,
  DEFAULT_DRILL_OPERATION_TYPES,
  DEFAULT_DRILL_SUCCESS_CRITERIA,
  DrillOperationType,
  DrillSuccessCriteria,
  UserPermission,
  WorkDay,
  ComplianceCheck,
  SafetyCheckItem,
  ComplianceCategory,
  CustomIncidentField,
  SystemLanguage,
  DEFAULT_COMPLIANCE_CATEGORIES,
  DEFAULT_SUPPORTED_LANGUAGES,
  DEFAULT_SAFETY_CHECK_ITEMS,
} from '@/types/admin';
import { CheckTypeField } from '@/types/compliance';
import { buildings } from '@/data/mockData';
import { getRolePermissionDefaults } from '@/lib/personnelAccess';
import { logAuditEvent } from '@/lib/auditLog';
import { notifyComplianceChecksAssigned } from '@/lib/notifications';
import { resolveCheckAssignedUsers } from '@/utils/complianceAssignments';
import { refreshMissedComplianceAssignments } from '@/lib/complianceMonitoring';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useAuthFetchOptional } from '@/hooks/useAuthFetch';
import { isApiSafetyModeEnabled } from '@/services/safetyApi';

const STORAGE_KEY = 'safeguard_admin_settings';
const SETTINGS_UPDATED_EVENT = 'safeguard_admin_settings_updated';
const AUTH_ACCOUNTS_STORAGE_KEY = 'auth_accounts';

interface AuthAccountRecord {
  id: string;
  email: string;
  name: string;
  role?: 'user' | 'admin';
}

const VALID_WORK_DAYS = new Set<WorkDay>([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

const VALID_SYSTEM_LANGUAGES = new Set<SystemLanguage>(DEFAULT_SUPPORTED_LANGUAGES);

const normalizeWorkDays = (value: unknown): WorkDay[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((day): day is WorkDay => typeof day === 'string' && VALID_WORK_DAYS.has(day as WorkDay));
};

const normalizeRequiredCoverageDays = (value: unknown): WorkDay[] => {
  const normalized = normalizeWorkDays(value);
  if (normalized.length === 0) {
    return ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
  }

  return ALL_WORK_DAYS.filter((day) => normalized.includes(day));
};

const normalizeSupportedLanguages = (value: unknown): SystemLanguage[] => {
  if (!Array.isArray(value)) {
    return DEFAULT_SUPPORTED_LANGUAGES;
  }

  const normalized = value.filter(
    (language): language is SystemLanguage =>
      typeof language === 'string' && VALID_SYSTEM_LANGUAGES.has(language as SystemLanguage),
  );

  if (normalized.length === 0) {
    return DEFAULT_SUPPORTED_LANGUAGES;
  }

  return DEFAULT_SUPPORTED_LANGUAGES.filter((language) => normalized.includes(language));
};

const normalizeDefaultLanguage = (value: unknown, supportedLanguages: SystemLanguage[]): SystemLanguage => {
  if (typeof value === 'string' && VALID_SYSTEM_LANGUAGES.has(value as SystemLanguage)) {
    const candidate = value as SystemLanguage;
    if (supportedLanguages.includes(candidate)) {
      return candidate;
    }
  }

  return supportedLanguages[0] ?? 'english';
};

const normalizeBranding = (value: unknown): BrandingSettings => {
  const parsed = (value ?? {}) as Partial<BrandingSettings>;
  const validColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

  const sanitizeText = (input: unknown, fallback: string) => {
    if (typeof input !== 'string') {
      return fallback;
    }
    const trimmed = input.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const sanitizePath = (input: unknown, fallback: string) => {
    if (typeof input !== 'string') {
      return fallback;
    }

    const trimmed = input.trim();
    if (trimmed.length === 0 || /^javascript:/i.test(trimmed)) {
      return fallback;
    }

    return trimmed;
  };

  const sanitizeColor = (input: unknown, fallback: string) => {
    if (typeof input !== 'string') {
      return fallback;
    }

    const trimmed = input.trim();
    return validColor.test(trimmed) ? trimmed : fallback;
  };

  return {
    appName: sanitizeText(parsed.appName, DEFAULT_BRANDING_SETTINGS.appName),
    appShortName: sanitizeText(parsed.appShortName, DEFAULT_BRANDING_SETTINGS.appShortName),
    appDescription: sanitizeText(parsed.appDescription, DEFAULT_BRANDING_SETTINGS.appDescription),
    themeColor: sanitizeColor(parsed.themeColor, DEFAULT_BRANDING_SETTINGS.themeColor),
    backgroundColor: sanitizeColor(parsed.backgroundColor, DEFAULT_BRANDING_SETTINGS.backgroundColor),
    faviconUrl: sanitizePath(parsed.faviconUrl, DEFAULT_BRANDING_SETTINGS.faviconUrl),
    appleTouchIconUrl: sanitizePath(parsed.appleTouchIconUrl, DEFAULT_BRANDING_SETTINGS.appleTouchIconUrl),
    socialImageUrl: sanitizePath(parsed.socialImageUrl, DEFAULT_BRANDING_SETTINGS.socialImageUrl),
  };
};

const parseAuthAccounts = (raw: string | null): AuthAccountRecord[] => {
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as AuthAccountRecord[];
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((entry) => !!entry?.id && !!entry?.email && !!entry?.name);
  } catch {
    return [];
  }
};

const parseStoredSettings = (stored: string | null): AdminSettings | null => {
  if (!stored) {
    return null;
  }

  try {
    const parsed = JSON.parse(stored) as {
      checkTypeFields?: unknown;
      healthOfficialsRequiredDays?: unknown;
      branding?: unknown;
      complianceScoring?: Partial<ComplianceScoringSettings> & {
        weights?: Partial<ComplianceScoringSettings['weights']>;
      };
      buildings: Array<Record<string, unknown>>;
      userPermissions: Array<Record<string, unknown>>;
      complianceChecks: Array<Record<string, unknown>>;
    };
    const parsedScoring = parsed.complianceScoring;
    const complianceScoring: ComplianceScoringSettings = {
      ...DEFAULT_COMPLIANCE_SCORING_SETTINGS,
      ...parsedScoring,
      weights: {
        ...DEFAULT_COMPLIANCE_SCORING_SETTINGS.weights,
        ...(parsedScoring?.weights ?? {}),
      },
      areaReportPeriod:
        parsedScoring?.areaReportPeriod === 'quarterly'
          ? 'quarterly'
          : 'monthly',
    };

    return {
      ...parsed,
      checkTypeFields: Array.isArray(parsed.checkTypeFields) ? parsed.checkTypeFields : [],
      complianceScoring,
      drillOperationTypes: Array.isArray((parsed as { drillOperationTypes?: unknown }).drillOperationTypes)
        ? ((parsed as { drillOperationTypes?: DrillOperationType[] }).drillOperationTypes ?? []).map((entry) => ({
            id: entry.id,
            name: entry.name,
            category: entry.category === 'emergency' ? 'emergency' : 'drill',
            enabled: entry.enabled !== false,
          }))
        : DEFAULT_DRILL_OPERATION_TYPES,
      drillSuccessCriteria: {
        ...DEFAULT_DRILL_SUCCESS_CRITERIA,
        ...((parsed as { drillSuccessCriteria?: Partial<DrillSuccessCriteria> }).drillSuccessCriteria ?? {}),
      },
      safetyCheckItems: Array.isArray((parsed as { safetyCheckItems?: unknown }).safetyCheckItems)
        ? ((parsed as { safetyCheckItems?: SafetyCheckItem[] }).safetyCheckItems ?? [])
        : DEFAULT_SAFETY_CHECK_ITEMS,
      complianceCategories: Array.isArray((parsed as { complianceCategories?: unknown }).complianceCategories)
        ? ((parsed as { complianceCategories?: ComplianceCategory[] }).complianceCategories ?? [])
        : DEFAULT_COMPLIANCE_CATEGORIES,
      customIncidentFields: Array.isArray((parsed as { customIncidentFields?: unknown }).customIncidentFields)
        ? ((parsed as { customIncidentFields?: CustomIncidentField[] }).customIncidentFields ?? [])
        : [],
      branding: normalizeBranding(parsed.branding),
      supportedLanguages: normalizeSupportedLanguages((parsed as { supportedLanguages?: unknown }).supportedLanguages),
      defaultLanguage: normalizeDefaultLanguage(
        (parsed as { defaultLanguage?: unknown }).defaultLanguage,
        normalizeSupportedLanguages((parsed as { supportedLanguages?: unknown }).supportedLanguages),
      ),
      healthOfficialsRequiredDays: normalizeRequiredCoverageDays(parsed.healthOfficialsRequiredDays),
      buildings: parsed.buildings.map((b) => {
        const building = b as unknown as CustomBuilding;
        return {
          ...building,
          createdAt: new Date(building.createdAt),
          updatedAt: new Date(building.updatedAt),
        };
      }),
      userPermissions: parsed.userPermissions.map((p) => {
        const permission = p as unknown as UserPermission;
        return {
          ...permission,
          workDays: normalizeWorkDays(permission.workDays),
          createdAt: new Date(permission.createdAt),
          updatedAt: new Date(permission.updatedAt),
        };
      }),
      complianceChecks: parsed.complianceChecks.map((c) => {
        const check = c as unknown as ComplianceCheck;
        const trainingDetails = check.trainingDetails;

        return {
          ...check,
          lastCompleted: check.lastCompleted ? new Date(check.lastCompleted) : undefined,
          nextDue: new Date(check.nextDue),
          startDate: check.startDate ? new Date(check.startDate) : undefined,
          endDate: check.endDate ? new Date(check.endDate) : undefined,
          lastMissedDueAt: check.lastMissedDueAt ? new Date(check.lastMissedDueAt) : undefined,
          lastMissedNotificationAt: check.lastMissedNotificationAt
            ? new Date(check.lastMissedNotificationAt)
            : undefined,
          floorIds: Array.isArray(check.floorIds) ? check.floorIds : [],
          areaIds: Array.isArray(check.areaIds) ? check.areaIds : [],
          assignedUsers: Array.isArray(check.assignedUsers) ? check.assignedUsers : [],
          assignedSafetyRoles: Array.isArray(check.assignedSafetyRoles) ? check.assignedSafetyRoles : [],
          recurrencePattern: check.recurrencePattern || (check.isRecurring ? 'monthly_same_date' : 'none'),
          recurrenceWeekOfMonth:
            check.recurrenceWeekOfMonth === 1 ||
            check.recurrenceWeekOfMonth === 2 ||
            check.recurrenceWeekOfMonth === 3 ||
            check.recurrenceWeekOfMonth === 4 ||
            check.recurrenceWeekOfMonth === 'last'
              ? check.recurrenceWeekOfMonth
              : undefined,
          recurrenceWeekday:
            check.recurrenceWeekday === 0 ||
            check.recurrenceWeekday === 1 ||
            check.recurrenceWeekday === 2 ||
            check.recurrenceWeekday === 3 ||
            check.recurrenceWeekday === 4 ||
            check.recurrenceWeekday === 5 ||
            check.recurrenceWeekday === 6
              ? check.recurrenceWeekday
              : undefined,
          trainingDetails: trainingDetails
            ? {
                ...trainingDetails,
                assignedDate: trainingDetails.assignedDate
                  ? new Date(trainingDetails.assignedDate)
                  : undefined,
                lastOutcomeAt: trainingDetails.lastOutcomeAt
                  ? new Date(trainingDetails.lastOutcomeAt)
                  : undefined,
                followUpDate: trainingDetails.followUpDate
                  ? new Date(trainingDetails.followUpDate)
                  : undefined,
              }
            : undefined,
        };
      }),
    };
  } catch {
    return null;
  }
};

const buildUniqueId = (prefix: string) => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
};

const getDefaultSettings = (): AdminSettings => ({
  buildings: buildings.map((b) => ({
    id: b.id,
    name: b.name,
    floors: b.floors.map((f) => ({
      id: f.id,
      buildingId: b.id,
      name: f.name,
      level: parseInt(f.name.match(/\d+/)?.[0] || '0'),
      areas: f.areas.map((a) => ({
        id: a.id,
        floorId: f.id,
        name: a.name,
      })),
    })),
    createdAt: new Date(),
    updatedAt: new Date(),
  })),
  userPermissions: [
    {
      id: 'user-1',
      userId: 'admin-1',
      userName: 'Safety Officer',
      email: 'safety@example.com',
      requiresAdditionalAssistance: false,
      role: 'super_admin',
      buildingAccess: ['building-1', 'building-2'],
      workDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      safetyRoles: ['health_safety_officer'],
      canStartDrills: true,
      canResolveIncidents: true,
      canManageUsers: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ],
  defaultLanguage: 'english',
  supportedLanguages: DEFAULT_SUPPORTED_LANGUAGES,
  healthOfficialsRequiredDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  complianceChecks: [],
  safetyCheckItems: DEFAULT_SAFETY_CHECK_ITEMS,
  complianceCategories: DEFAULT_COMPLIANCE_CATEGORIES,
  customIncidentFields: [
    { id: 'witnesses', name: 'witnesses', label: 'Witnesses', type: 'textarea', required: false, placeholder: 'List any witnesses...', order: 1, enabled: true },
    { id: 'immediate-action', name: 'immediate_action', label: 'Immediate Action Taken', type: 'textarea', required: false, placeholder: 'Describe any immediate actions...', order: 2, enabled: true },
    { id: 'injury-reported', name: 'injury_reported', label: 'Injury Reported', type: 'checkbox', required: false, order: 3, enabled: true },
  ],
  checkTypeFields: [],
  complianceScoring: DEFAULT_COMPLIANCE_SCORING_SETTINGS,
  drillOperationTypes: DEFAULT_DRILL_OPERATION_TYPES,
  drillSuccessCriteria: DEFAULT_DRILL_SUCCESS_CRITERIA,
  branding: DEFAULT_BRANDING_SETTINGS,
});

export function useAdminSettings() {
  const authContext = useOptionalAuth();
  const user = authContext?.user ?? null;
  const authFetch = useAuthFetchOptional();
  const apiModeEnabled = isApiSafetyModeEnabled();
  const [settings, setSettings] = useState<AdminSettings>(() => {
    const parsed = parseStoredSettings(localStorage.getItem(STORAGE_KEY));
    return parsed ?? getDefaultSettings();
  });
  const settingsRef = useRef(settings);

  const [isLoading, setIsLoading] = useState(false);
  const [lastSuccessfulSyncAt, setLastSuccessfulSyncAt] = useState<string | null>(null);

  const persistAdminSetting = useCallback(
    (settingKey: string, value: unknown) => {
      if (!apiModeEnabled) {
        return;
      }

      void authFetch(`/api/v1/admin/settings/${encodeURIComponent(settingKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ value }),
      }).then(() => {
        setLastSuccessfulSyncAt(new Date().toISOString());
      }).catch(() => {
        // Keep local state as fallback when persistence fails.
      });
    },
    [apiModeEnabled, authFetch],
  );

  const persistUserPermissions = useCallback(
    (permissions: UserPermission[]) => {
      if (!apiModeEnabled) {
        return;
      }

      void authFetch('/api/v1/admin/user-permissions', {
        method: 'PUT',
        body: JSON.stringify({ permissions }),
      }).then(() => {
        setLastSuccessfulSyncAt(new Date().toISOString());
      }).catch(() => {
        // Keep local state as fallback when persistence fails.
      });
    },
    [apiModeEnabled, authFetch],
  );

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if (!apiModeEnabled || !user) {
      return;
    }

    let active = true;

    const hydrateFromApi = async () => {
      setIsLoading(true);

      try {
        const [settingsResponse, permissionsResponse, syncStatusResponse] = await Promise.all([
          authFetch('/api/v1/admin/settings'),
          authFetch('/api/v1/admin/user-permissions'),
          authFetch('/api/v1/admin/settings-sync-status'),
        ]);

        if (!active) {
          return;
        }

        const remoteSyncAt = (syncStatusResponse as { data?: { lastSyncAt?: string | null } }).data?.lastSyncAt ?? null;
        setLastSuccessfulSyncAt(remoteSyncAt);

        const settingsRows = Array.isArray((settingsResponse as { data?: unknown[] }).data)
          ? ((settingsResponse as { data?: Array<{ setting_key?: string; setting_value_json?: unknown }> }).data ?? [])
          : [];

        const byKey = new Map<string, unknown>();
        settingsRows.forEach((row) => {
          if (typeof row?.setting_key === 'string') {
            byKey.set(row.setting_key, row.setting_value_json);
          }
        });

        const remotePermissions = Array.isArray((permissionsResponse as { data?: unknown[] }).data)
          ? (((permissionsResponse as { data?: unknown[] }).data ?? []) as UserPermission[]).map((entry) => ({
              ...entry,
              workDays: normalizeWorkDays(entry.workDays),
              createdAt: entry.createdAt ? new Date(entry.createdAt) : new Date(),
              updatedAt: entry.updatedAt ? new Date(entry.updatedAt) : new Date(),
            }))
          : [];

        setSettings((prev) => {
          const buildings = Array.isArray(byKey.get('buildings'))
            ? (byKey.get('buildings') as CustomBuilding[]).map((building) => ({
                ...building,
                floors: Array.isArray(building.floors)
                  ? building.floors.map((floor) => ({
                      ...floor,
                      areas: Array.isArray(floor.areas) ? floor.areas : [],
                    }))
                  : [],
                createdAt: new Date(building.createdAt),
                updatedAt: new Date(building.updatedAt),
              }))
            : prev.buildings;

          const supportedLanguages = normalizeSupportedLanguages(byKey.get('supported_languages') ?? prev.supportedLanguages);
          const defaultLanguage = normalizeDefaultLanguage(byKey.get('default_language') ?? prev.defaultLanguage, supportedLanguages);
          const branding = normalizeBranding(byKey.get('branding') ?? prev.branding);
          const healthOfficialsRequiredDays = normalizeRequiredCoverageDays(
            byKey.get('health_officials_required_days') ?? prev.healthOfficialsRequiredDays,
          );

          const complianceScoringValue = byKey.get('compliance_scoring');
          const complianceScoringPatch =
            complianceScoringValue && typeof complianceScoringValue === 'object'
              ? (complianceScoringValue as Partial<ComplianceScoringSettings>)
              : {};

          const complianceScoring: ComplianceScoringSettings = {
            ...DEFAULT_COMPLIANCE_SCORING_SETTINGS,
            ...(prev.complianceScoring ?? {}),
            ...complianceScoringPatch,
            weights: {
              ...DEFAULT_COMPLIANCE_SCORING_SETTINGS.weights,
              ...(prev.complianceScoring?.weights ?? {}),
              ...((complianceScoringPatch.weights ?? {}) as Partial<ComplianceScoringSettings['weights']>),
            },
          };

          const drillOperationTypes = Array.isArray(byKey.get('drill_operation_types'))
            ? (byKey.get('drill_operation_types') as DrillOperationType[])
            : prev.drillOperationTypes;

          const complianceChecks = Array.isArray(byKey.get('compliance_checks'))
            ? (byKey.get('compliance_checks') as ComplianceCheck[]).map((check) => ({
                ...check,
                lastCompleted: check.lastCompleted ? new Date(check.lastCompleted as string | number | Date) : undefined,
                nextDue: new Date(check.nextDue as string | number | Date),
                startDate: check.startDate ? new Date(check.startDate as string | number | Date) : undefined,
                endDate: check.endDate ? new Date(check.endDate as string | number | Date) : undefined,
                lastMissedDueAt: check.lastMissedDueAt
                  ? new Date(check.lastMissedDueAt as string | number | Date)
                  : undefined,
                lastMissedNotificationAt: check.lastMissedNotificationAt
                  ? new Date(check.lastMissedNotificationAt as string | number | Date)
                  : undefined,
                floorIds: Array.isArray(check.floorIds) ? check.floorIds : [],
                areaIds: Array.isArray(check.areaIds) ? check.areaIds : [],
                assignedUsers: Array.isArray(check.assignedUsers) ? check.assignedUsers : [],
                assignedSafetyRoles: Array.isArray(check.assignedSafetyRoles) ? check.assignedSafetyRoles : [],
                recurrencePattern: check.recurrencePattern || (check.isRecurring ? 'monthly_same_date' : 'none'),
                recurrenceWeekOfMonth:
                  check.recurrenceWeekOfMonth === 1 ||
                  check.recurrenceWeekOfMonth === 2 ||
                  check.recurrenceWeekOfMonth === 3 ||
                  check.recurrenceWeekOfMonth === 4 ||
                  check.recurrenceWeekOfMonth === 'last'
                    ? check.recurrenceWeekOfMonth
                    : undefined,
                recurrenceWeekday:
                  check.recurrenceWeekday === 0 ||
                  check.recurrenceWeekday === 1 ||
                  check.recurrenceWeekday === 2 ||
                  check.recurrenceWeekday === 3 ||
                  check.recurrenceWeekday === 4 ||
                  check.recurrenceWeekday === 5 ||
                  check.recurrenceWeekday === 6
                    ? check.recurrenceWeekday
                    : undefined,
                trainingDetails: check.trainingDetails
                  ? {
                      ...check.trainingDetails,
                      assignedDate: check.trainingDetails.assignedDate
                        ? new Date(check.trainingDetails.assignedDate as string | number | Date)
                        : undefined,
                      lastOutcomeAt: check.trainingDetails.lastOutcomeAt
                        ? new Date(check.trainingDetails.lastOutcomeAt as string | number | Date)
                        : undefined,
                      followUpDate: check.trainingDetails.followUpDate
                        ? new Date(check.trainingDetails.followUpDate as string | number | Date)
                        : undefined,
                    }
                  : undefined,
              }))
            : prev.complianceChecks;

          const safetyCheckItems = Array.isArray(byKey.get('safety_check_items'))
            ? (byKey.get('safety_check_items') as SafetyCheckItem[])
            : prev.safetyCheckItems;

          const customIncidentFields = Array.isArray(byKey.get('custom_incident_fields'))
            ? (byKey.get('custom_incident_fields') as CustomIncidentField[])
            : prev.customIncidentFields;

          const checkTypeFields = Array.isArray(byKey.get('check_type_fields'))
            ? (byKey.get('check_type_fields') as CheckTypeField[])
            : prev.checkTypeFields;

          const complianceCategories = Array.isArray(byKey.get('compliance_categories'))
            ? (byKey.get('compliance_categories') as ComplianceCategory[])
            : prev.complianceCategories;

          const drillSuccessCriteriaValue = byKey.get('drill_success_criteria');
          const drillSuccessCriteriaPatch =
            drillSuccessCriteriaValue && typeof drillSuccessCriteriaValue === 'object'
              ? (drillSuccessCriteriaValue as Partial<DrillSuccessCriteria>)
              : {};

          return {
            ...prev,
            buildings,
            supportedLanguages,
            defaultLanguage,
            branding,
            healthOfficialsRequiredDays,
            complianceScoring,
            drillOperationTypes,
            complianceChecks,
            safetyCheckItems,
            customIncidentFields,
            checkTypeFields,
            complianceCategories,
            drillSuccessCriteria: {
              ...DEFAULT_DRILL_SUCCESS_CRITERIA,
              ...(prev.drillSuccessCriteria ?? {}),
              ...drillSuccessCriteriaPatch,
            },
            userPermissions: remotePermissions,
          };
        });
      } catch {
        // Continue with local fallback state.
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    void hydrateFromApi();

    return () => {
      active = false;
    };
  }, [apiModeEnabled, authFetch, user]);

  const logSettingsAction = useCallback(
    (event: {
      action: string;
      description: string;
      location?: {
        buildingId?: string;
        floorId?: string;
        areaId?: string;
        areaIds?: string[];
      };
      metadata?: Record<string, string | number | boolean | null>;
    }) => {
      logAuditEvent({
        module: 'admin_settings',
        action: event.action,
        description: event.description,
        location: event.location,
        metadata: event.metadata,
      });
    },
    [],
  );

  // Persist to localStorage
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent(SETTINGS_UPDATED_EVENT));
  }, [settings]);

  // Ensure any auth account exists in user permissions (default viewer unless account is admin)
  useEffect(() => {
    const authAccounts = parseAuthAccounts(localStorage.getItem(AUTH_ACCOUNTS_STORAGE_KEY));
    if (authAccounts.length === 0) {
      return;
    }

    const normalizedPermissions = settings.userPermissions.map((permission) => ({
      id: permission.id,
      userId: permission.userId,
      email: permission.email.trim().toLowerCase(),
    }));

    const missingAccounts = authAccounts.filter((account) => {
      const email = account.email.trim().toLowerCase();
      return !normalizedPermissions.some(
        (permission) => permission.userId === account.id || permission.id === account.id || permission.email === email,
      );
    });

    if (missingAccounts.length === 0) {
      return;
    }

    const now = new Date();
    const additions: UserPermission[] = missingAccounts.map((account, index) => {
      const mappedRole = account.role === 'admin' ? 'admin' : 'viewer';
      const defaults = getRolePermissionDefaults(mappedRole);
      return {
        id: `perm-auth-${Date.now()}-${index}`,
        userId: account.id,
        userName: account.name,
        email: account.email.trim().toLowerCase(),
        requiresAdditionalAssistance: false,
        role: mappedRole,
        buildingAccess: [],
        primaryFloorId: undefined,
        primaryAreaId: undefined,
        workDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
        safetyRoles: [],
        canStartDrills: defaults.canStartDrills,
        canResolveIncidents: defaults.canResolveIncidents,
        canManageUsers: defaults.canManageUsers,
        createdAt: now,
        updatedAt: now,
      };
    });

    setSettings((prev) => ({
      ...prev,
      userPermissions: [...prev.userPermissions, ...additions],
    }));
  }, [settings.userPermissions]);

  // Keep multiple hook instances in sync (same-tab + cross-tab)
  useEffect(() => {
    const syncFromStorage = () => {
      const stored = localStorage.getItem(STORAGE_KEY);
      const parsed = parseStoredSettings(stored);
      if (!parsed) {
        return;
      }

      const current = JSON.stringify(settings);
      if (stored !== current) {
        setSettings(parsed);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        syncFromStorage();
      }
    };

    const handleLocalUpdate = () => {
      syncFromStorage();
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleLocalUpdate);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleLocalUpdate);
    };
  }, [settings]);

  // Building operations
  const addBuilding = useCallback((building: Omit<CustomBuilding, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newBuilding: CustomBuilding = {
      ...building,
      id: buildUniqueId('building'),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    setSettings((prev) => {
      const nextBuildings = [...prev.buildings, newBuilding];
      persistAdminSetting('buildings', nextBuildings);

      return {
        ...prev,
        buildings: nextBuildings,
      };
    });

    logSettingsAction({
      action: 'add_building',
      description: `Added building "${newBuilding.name}"`,
      location: { buildingId: newBuilding.id },
    });

    return newBuilding;
  }, [logSettingsAction, persistAdminSetting]);

  const updateBuilding = useCallback((id: string, updates: Partial<CustomBuilding>) => {
    const existing = settingsRef.current.buildings.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextBuildings = prev.buildings.map((b) =>
        b.id === id ? { ...b, ...updates, updatedAt: new Date() } : b
      );

      persistAdminSetting('buildings', nextBuildings);

      return {
        ...prev,
        buildings: nextBuildings,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'update_building',
        description: `Updated building "${existing.name}"`,
        location: { buildingId: existing.id },
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const deleteBuilding = useCallback((id: string) => {
    const existing = settingsRef.current.buildings.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextBuildings = prev.buildings.filter((b) => b.id !== id);
      persistAdminSetting('buildings', nextBuildings);

      return {
        ...prev,
        buildings: nextBuildings,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'delete_building',
        description: `Deleted building "${existing.name}"`,
        location: { buildingId: existing.id },
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const updateComplianceCategories = useCallback((categories: ComplianceCategory[]) => {
    setSettings((prev) => ({
      ...prev,
      complianceCategories: categories,
    }));

    persistAdminSetting('compliance_categories', categories);

    logSettingsAction({
      action: 'update_compliance_categories',
      description: 'Updated compliance categories',
      metadata: { count: categories.length },
    });
  }, [logSettingsAction, persistAdminSetting]);

  // User permission operations
  const addUserPermission = useCallback((permission: Omit<UserPermission, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newPermission: UserPermission = {
      ...permission,
      id: `perm-${Date.now()}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const nextSettings: AdminSettings = {
      ...settingsRef.current,
      userPermissions: [...settingsRef.current.userPermissions, newPermission],
    };

    setSettings(nextSettings);
    refreshMissedComplianceAssignments(nextSettings);
    persistUserPermissions(nextSettings.userPermissions);

    logSettingsAction({
      action: 'add_user_permission',
      description: `Added user permission for ${newPermission.userName}`,
      location: {
        buildingId: newPermission.buildingAccess[0],
        floorId: newPermission.primaryFloorId,
        areaId: newPermission.primaryAreaId,
      },
    });

    return newPermission;
  }, [logSettingsAction, persistUserPermissions]);

  const bulkAddUserPermissions = useCallback((permissions: Omit<UserPermission, 'id' | 'createdAt' | 'updatedAt'>[]) => {
    const newPermissions: UserPermission[] = permissions.map((permission, index) => ({
      ...permission,
      id: `perm-${Date.now()}-${index}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const nextSettings: AdminSettings = {
      ...settingsRef.current,
      userPermissions: [...settingsRef.current.userPermissions, ...newPermissions],
    };

    setSettings(nextSettings);
    refreshMissedComplianceAssignments(nextSettings);
    persistUserPermissions(nextSettings.userPermissions);

    logSettingsAction({
      action: 'bulk_add_user_permissions',
      description: `Bulk added ${newPermissions.length} user permission entries`,
      metadata: { count: newPermissions.length },
    });

    return newPermissions;
  }, [logSettingsAction, persistUserPermissions]);

  const updateUserPermission = useCallback((id: string, updates: Partial<UserPermission>) => {
    const existing = settingsRef.current.userPermissions.find((entry) => entry.id === id);

    const nextSettings: AdminSettings = {
      ...settingsRef.current,
      userPermissions: settingsRef.current.userPermissions.map((permission) =>
        permission.id === id ? { ...permission, ...updates, updatedAt: new Date() } : permission,
      ),
    };

    setSettings(nextSettings);
    refreshMissedComplianceAssignments(nextSettings);
    persistUserPermissions(nextSettings.userPermissions);

    if (existing) {
      logSettingsAction({
        action: 'update_user_permission',
        description: `Updated user permission for ${existing.userName}`,
        location: {
          buildingId: updates.buildingAccess?.[0] ?? existing.buildingAccess[0],
          floorId: updates.primaryFloorId ?? existing.primaryFloorId,
          areaId: updates.primaryAreaId ?? existing.primaryAreaId,
        },
      });
    }
  }, [logSettingsAction, persistUserPermissions]);

  const upsertUserPermissionByIdentity = useCallback((permission: Omit<UserPermission, 'id' | 'createdAt' | 'updatedAt'>) => {
    const normalizedEmail = permission.email.trim().toLowerCase();
    const now = new Date();
    const stored = apiModeEnabled ? null : parseStoredSettings(localStorage.getItem(STORAGE_KEY));
    const baseSettings = stored ?? settingsRef.current;

    const existing = baseSettings.userPermissions.find(
      (entry) =>
        entry.userId === permission.userId ||
        entry.email.trim().toLowerCase() === normalizedEmail,
    );

    const nextPermission: UserPermission = existing
      ? {
          ...existing,
          ...permission,
          email: normalizedEmail,
          workDays: normalizeWorkDays(permission.workDays),
          updatedAt: now,
        }
      : {
          ...permission,
          email: normalizedEmail,
          workDays: normalizeWorkDays(permission.workDays),
          id: `perm-${Date.now()}`,
          createdAt: now,
          updatedAt: now,
        };

    const nextSettings: AdminSettings = {
      ...baseSettings,
      userPermissions: existing
        ? baseSettings.userPermissions.map((entry) => (entry.id === existing.id ? nextPermission : entry))
        : [...baseSettings.userPermissions, nextPermission],
    };

    if (!apiModeEnabled) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSettings));
      window.dispatchEvent(new CustomEvent(SETTINGS_UPDATED_EVENT));
    }
    setSettings(nextSettings);
    refreshMissedComplianceAssignments(nextSettings);
    persistUserPermissions(nextSettings.userPermissions);

    logSettingsAction({
      action: existing ? 'update_user_permission_identity' : 'add_user_permission_identity',
      description: `${existing ? 'Updated' : 'Added'} permission via identity for ${permission.userName}`,
      location: {
        buildingId: permission.buildingAccess[0],
        floorId: permission.primaryFloorId,
        areaId: permission.primaryAreaId,
      },
    });

    return nextPermission;
  }, [apiModeEnabled, logSettingsAction, persistUserPermissions]);

  const deleteUserPermission = useCallback((id: string) => {
    const existing = settingsRef.current.userPermissions.find((entry) => entry.id === id);

    const nextSettings: AdminSettings = {
      ...settingsRef.current,
      userPermissions: settingsRef.current.userPermissions.filter((permission) => permission.id !== id),
    };

    setSettings(nextSettings);
    refreshMissedComplianceAssignments(nextSettings);
    persistUserPermissions(nextSettings.userPermissions);

    if (existing) {
      logSettingsAction({
        action: 'delete_user_permission',
        description: `Deleted user permission for ${existing.userName}`,
        location: {
          buildingId: existing.buildingAccess[0],
          floorId: existing.primaryFloorId,
          areaId: existing.primaryAreaId,
        },
      });
    }
  }, [logSettingsAction, persistUserPermissions]);

  const updateHealthOfficialsRequiredDays = useCallback((days: WorkDay[]) => {
    const normalized = normalizeRequiredCoverageDays(days);
    setSettings((prev) => ({
      ...prev,
      healthOfficialsRequiredDays: normalized,
    }));
    persistAdminSetting('health_officials_required_days', normalized);

    logSettingsAction({
      action: 'update_coverage_days',
      description: 'Updated required coverage days for Health & Safety officials',
      metadata: { selectedDays: normalized.join(', ') },
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateComplianceScoring = useCallback((updates: Partial<ComplianceScoringSettings>) => {
    setSettings((prev) => {
      const nextComplianceScoring = {
        ...DEFAULT_COMPLIANCE_SCORING_SETTINGS,
        ...(prev.complianceScoring ?? {}),
        ...updates,
        weights: {
          ...DEFAULT_COMPLIANCE_SCORING_SETTINGS.weights,
          ...(prev.complianceScoring?.weights ?? {}),
          ...(updates.weights ?? {}),
        },
      };

      persistAdminSetting('compliance_scoring', nextComplianceScoring);

      return {
        ...prev,
        complianceScoring: nextComplianceScoring,
      };
    });

    logSettingsAction({
      action: 'update_compliance_scoring',
      description: 'Updated compliance scoring settings',
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateDrillOperationTypes = useCallback((operationTypes: DrillOperationType[]) => {
    setSettings((prev) => ({
      ...prev,
      drillOperationTypes: operationTypes,
    }));
    persistAdminSetting('drill_operation_types', operationTypes);

    logSettingsAction({
      action: 'update_drill_operation_types',
      description: 'Updated drill and emergency operation type settings',
      metadata: { count: operationTypes.length },
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateDrillSuccessCriteria = useCallback((updates: Partial<DrillSuccessCriteria>) => {
    setSettings((prev) => {
      const nextDrillSuccessCriteria = {
        ...DEFAULT_DRILL_SUCCESS_CRITERIA,
        ...(prev.drillSuccessCriteria ?? {}),
        ...updates,
      };

      persistAdminSetting('drill_success_criteria', nextDrillSuccessCriteria);

      return {
        ...prev,
        drillSuccessCriteria: nextDrillSuccessCriteria,
      };
    });

    logSettingsAction({
      action: 'update_drill_success_criteria',
      description: 'Updated drill success criteria thresholds',
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateSupportedLanguages = useCallback((languages: SystemLanguage[]) => {
    const normalized = normalizeSupportedLanguages(languages);

    setSettings((prev) => {
      const nextDefaultLanguage = normalizeDefaultLanguage(prev.defaultLanguage, normalized);
      persistAdminSetting('supported_languages', normalized);
      persistAdminSetting('default_language', nextDefaultLanguage);

      return {
        ...prev,
        supportedLanguages: normalized,
        defaultLanguage: nextDefaultLanguage,
      };
    });

    logSettingsAction({
      action: 'update_supported_languages',
      description: 'Updated supported system languages',
      metadata: { count: normalized.length },
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateDefaultLanguage = useCallback((language: SystemLanguage) => {
    setSettings((prev) => {
      const nextDefaultLanguage = normalizeDefaultLanguage(language, prev.supportedLanguages);
      persistAdminSetting('default_language', nextDefaultLanguage);
      return {
        ...prev,
        defaultLanguage: nextDefaultLanguage,
      };
    });

    logSettingsAction({
      action: 'update_default_language',
      description: `Updated default system language to ${language}`,
    });
  }, [logSettingsAction, persistAdminSetting]);

  const updateBranding = useCallback((updates: Partial<BrandingSettings>) => {
    setSettings((prev) => {
      const nextBranding = normalizeBranding({
        ...DEFAULT_BRANDING_SETTINGS,
        ...(prev.branding ?? {}),
        ...updates,
      });

      persistAdminSetting('branding', nextBranding);

      return {
        ...prev,
        branding: nextBranding,
      };
    });

    logSettingsAction({
      action: 'update_branding_settings',
      description: 'Updated application branding settings',
    });
  }, [logSettingsAction, persistAdminSetting]);

  // Compliance check operations
  const addComplianceCheck = useCallback((check: Omit<ComplianceCheck, 'id'>) => {
    const newCheck: ComplianceCheck = {
      ...check,
      id: `check-${Date.now()}`,
    };
    setSettings((prev) => {
      const nextComplianceChecks = [...prev.complianceChecks, newCheck];
      persistAdminSetting('compliance_checks', nextComplianceChecks);

      return {
        ...prev,
        complianceChecks: nextComplianceChecks,
      };
    });

    logSettingsAction({
      action: 'add_compliance_check',
      description: `Added compliance check "${newCheck.name}"`,
      location: {
        buildingId: newCheck.buildingIds[0],
        floorId: newCheck.floorIds?.[0],
        areaId: newCheck.areaIds?.[0],
        areaIds: newCheck.areaIds,
      },
    });

    const resolvedAssignees = resolveCheckAssignedUsers(
      newCheck,
      settingsRef.current.userPermissions,
      settingsRef.current.buildings,
    );

    if (resolvedAssignees.length > 0) {
      notifyComplianceChecksAssigned({
        assignedChecks: [
          {
            checkId: newCheck.id,
            checkName: newCheck.name,
            dueAt: new Date(newCheck.nextDue),
            assignedUserIds: resolvedAssignees.map((entry) => entry.id),
            areaIds: newCheck.areaIds,
            buildingIds: newCheck.buildingIds,
          },
        ],
        userPermissions: settingsRef.current.userPermissions,
      });
    }

    return newCheck;
  }, [logSettingsAction, persistAdminSetting]);

  const updateComplianceCheck = useCallback((id: string, updates: Partial<ComplianceCheck>) => {
    const existing = settingsRef.current.complianceChecks.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextComplianceChecks = prev.complianceChecks.map((c) =>
        c.id === id ? { ...c, ...updates } : c
      );

      persistAdminSetting('compliance_checks', nextComplianceChecks);

      return {
        ...prev,
        complianceChecks: nextComplianceChecks,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'update_compliance_check',
        description: `Updated compliance check "${existing.name}"`,
        location: {
          buildingId: updates.buildingIds?.[0] ?? existing.buildingIds[0],
          floorId: updates.floorIds?.[0] ?? existing.floorIds?.[0],
          areaId: updates.areaIds?.[0] ?? existing.areaIds?.[0],
          areaIds: updates.areaIds ?? existing.areaIds,
        },
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const deleteComplianceCheck = useCallback((id: string) => {
    const existing = settingsRef.current.complianceChecks.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextComplianceChecks = prev.complianceChecks.filter((c) => c.id !== id);
      persistAdminSetting('compliance_checks', nextComplianceChecks);

      return {
        ...prev,
        complianceChecks: nextComplianceChecks,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'delete_compliance_check',
        description: `Deleted compliance check "${existing.name}"`,
        location: {
          buildingId: existing.buildingIds[0],
          floorId: existing.floorIds?.[0],
          areaId: existing.areaIds?.[0],
          areaIds: existing.areaIds,
        },
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  // Safety check item operations
  const addSafetyCheckItem = useCallback((item: Omit<SafetyCheckItem, 'id'>) => {
    const newItem: SafetyCheckItem = {
      ...item,
      id: `item-${Date.now()}`,
    };
    setSettings((prev) => {
      const nextSafetyCheckItems = [...prev.safetyCheckItems, newItem];
      persistAdminSetting('safety_check_items', nextSafetyCheckItems);

      return {
        ...prev,
        safetyCheckItems: nextSafetyCheckItems,
      };
    });

    logSettingsAction({
      action: 'add_safety_check_item',
      description: `Added safety check item "${newItem.name}"`,
    });

    return newItem;
  }, [logSettingsAction, persistAdminSetting]);

  const updateSafetyCheckItem = useCallback((id: string, updates: Partial<SafetyCheckItem>) => {
    const existing = settingsRef.current.safetyCheckItems.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextSafetyCheckItems = prev.safetyCheckItems.map((i) =>
        i.id === id ? { ...i, ...updates } : i
      );
      persistAdminSetting('safety_check_items', nextSafetyCheckItems);

      return {
        ...prev,
        safetyCheckItems: nextSafetyCheckItems,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'update_safety_check_item',
        description: `Updated safety check item "${existing.name}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const deleteSafetyCheckItem = useCallback((id: string) => {
    const existing = settingsRef.current.safetyCheckItems.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextSafetyCheckItems = prev.safetyCheckItems.filter((i) => i.id !== id);
      persistAdminSetting('safety_check_items', nextSafetyCheckItems);

      return {
        ...prev,
        safetyCheckItems: nextSafetyCheckItems,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'delete_safety_check_item',
        description: `Deleted safety check item "${existing.name}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  // Custom incident field operations
  const addCustomIncidentField = useCallback((field: Omit<CustomIncidentField, 'id'>) => {
    const newField: CustomIncidentField = {
      ...field,
      id: `field-${Date.now()}`,
    };
    setSettings((prev) => {
      const nextCustomIncidentFields = [...prev.customIncidentFields, newField];
      persistAdminSetting('custom_incident_fields', nextCustomIncidentFields);

      return {
        ...prev,
        customIncidentFields: nextCustomIncidentFields,
      };
    });

    logSettingsAction({
      action: 'add_incident_field',
      description: `Added custom incident field "${newField.label}"`,
    });

    return newField;
  }, [logSettingsAction, persistAdminSetting]);

  const updateCustomIncidentField = useCallback((id: string, updates: Partial<CustomIncidentField>) => {
    const existing = settingsRef.current.customIncidentFields.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextCustomIncidentFields = prev.customIncidentFields.map((f) =>
        f.id === id ? { ...f, ...updates } : f
      );
      persistAdminSetting('custom_incident_fields', nextCustomIncidentFields);

      return {
        ...prev,
        customIncidentFields: nextCustomIncidentFields,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'update_incident_field',
        description: `Updated custom incident field "${existing.label}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const deleteCustomIncidentField = useCallback((id: string) => {
    const existing = settingsRef.current.customIncidentFields.find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextCustomIncidentFields = prev.customIncidentFields.filter((f) => f.id !== id);
      persistAdminSetting('custom_incident_fields', nextCustomIncidentFields);

      return {
        ...prev,
        customIncidentFields: nextCustomIncidentFields,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'delete_incident_field',
        description: `Deleted custom incident field "${existing.label}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  // Check type field operations
  const addCheckTypeField = useCallback((field: Omit<CheckTypeField, 'id'>) => {
    const newField: CheckTypeField = { ...field, id: buildUniqueId('ctfield') };
    setSettings((prev) => {
      const nextCheckTypeFields = [...(prev.checkTypeFields || []), newField];
      persistAdminSetting('check_type_fields', nextCheckTypeFields);

      return {
        ...prev,
        checkTypeFields: nextCheckTypeFields,
      };
    });

    logSettingsAction({
      action: 'add_check_type_field',
      description: `Added check type field "${newField.label}"`,
    });

    return newField;
  }, [logSettingsAction, persistAdminSetting]);

  const updateCheckTypeField = useCallback((id: string, updates: Partial<CheckTypeField>) => {
    const existing = (settingsRef.current.checkTypeFields || []).find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextCheckTypeFields = (prev.checkTypeFields || []).map((f) => (f.id === id ? { ...f, ...updates } : f));
      persistAdminSetting('check_type_fields', nextCheckTypeFields);

      return {
        ...prev,
        checkTypeFields: nextCheckTypeFields,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'update_check_type_field',
        description: `Updated check type field "${existing.label}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const deleteCheckTypeField = useCallback((id: string) => {
    const existing = (settingsRef.current.checkTypeFields || []).find((entry) => entry.id === id);

    setSettings((prev) => {
      const nextCheckTypeFields = (prev.checkTypeFields || []).filter((f) => f.id !== id);
      persistAdminSetting('check_type_fields', nextCheckTypeFields);

      return {
        ...prev,
        checkTypeFields: nextCheckTypeFields,
      };
    });

    if (existing) {
      logSettingsAction({
        action: 'delete_check_type_field',
        description: `Deleted check type field "${existing.label}"`,
      });
    }
  }, [logSettingsAction, persistAdminSetting]);

  const resetToDefaults = useCallback(() => {
    const defaults = getDefaultSettings();
    setSettings(defaults);

    persistUserPermissions(defaults.userPermissions);
    persistAdminSetting('health_officials_required_days', defaults.healthOfficialsRequiredDays);
    persistAdminSetting('compliance_scoring', defaults.complianceScoring);
    persistAdminSetting('drill_operation_types', defaults.drillOperationTypes);
    persistAdminSetting('drill_success_criteria', defaults.drillSuccessCriteria);
    persistAdminSetting('supported_languages', defaults.supportedLanguages);
    persistAdminSetting('default_language', defaults.defaultLanguage);
    persistAdminSetting('branding', defaults.branding);
    persistAdminSetting('buildings', defaults.buildings);
    persistAdminSetting('compliance_categories', defaults.complianceCategories);
    persistAdminSetting('compliance_checks', defaults.complianceChecks);
    persistAdminSetting('safety_check_items', defaults.safetyCheckItems);
    persistAdminSetting('custom_incident_fields', defaults.customIncidentFields);
    persistAdminSetting('check_type_fields', defaults.checkTypeFields);

    logSettingsAction({
      action: 'reset_admin_settings',
      description: 'Reset all admin settings to defaults',
    });
  }, [logSettingsAction, persistAdminSetting, persistUserPermissions]);

  return {
    settings,
    isLoading,
    lastSuccessfulSyncAt,
    // Buildings
    addBuilding,
    updateBuilding,
    deleteBuilding,
    // User permissions
    addUserPermission,
    bulkAddUserPermissions,
    updateUserPermission,
    upsertUserPermissionByIdentity,
    deleteUserPermission,
    updateHealthOfficialsRequiredDays,
    updateComplianceScoring,
    updateDrillOperationTypes,
    updateDrillSuccessCriteria,
    updateSupportedLanguages,
    updateDefaultLanguage,
    updateBranding,
    updateComplianceCategories,
    // Compliance checks
    addComplianceCheck,
    updateComplianceCheck,
    deleteComplianceCheck,
    // Safety check items
    addSafetyCheckItem,
    updateSafetyCheckItem,
    deleteSafetyCheckItem,
    // Custom incident fields
    addCustomIncidentField,
    updateCustomIncidentField,
    deleteCustomIncidentField,
    // Check type custom fields
    addCheckTypeField,
    updateCheckTypeField,
    deleteCheckTypeField,
    // Reset
    resetToDefaults,
  };
}
