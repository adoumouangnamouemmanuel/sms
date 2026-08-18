import {
  type AdvanceSetupStepRequest,
  type SetupCalendarRequest,
  type SetupClassLevelsRequest,
  type SetupSchoolProfileRequest,
  type SetupStateResponse,
} from '@edutrack/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  advanceSetupStep,
  completeSetup,
  getSetupState,
  saveSchoolProfile,
  saveSetupCalendar,
  saveSetupClassLevels,
  type SetupRequestOptions,
} from './setupApi';
import { resolveSetupErrorMessageKey } from './setupErrors';

export interface SetupClient {
  advanceStep: (
    input: AdvanceSetupStepRequest,
    options?: SetupRequestOptions
  ) => Promise<SetupStateResponse>;
  complete: (options?: SetupRequestOptions) => Promise<SetupStateResponse>;
  getState: (options?: SetupRequestOptions) => Promise<SetupStateResponse>;
  saveCalendar: (
    input: SetupCalendarRequest,
    options?: SetupRequestOptions
  ) => Promise<SetupStateResponse>;
  saveClassLevels: (
    input: SetupClassLevelsRequest,
    options?: SetupRequestOptions
  ) => Promise<SetupStateResponse>;
  saveProfile: (
    input: SetupSchoolProfileRequest,
    options?: SetupRequestOptions
  ) => Promise<SetupStateResponse>;
}

export interface UseSetupStateOptions {
  apiBaseUrl: string | null;
  capabilityToken?: string;
  client?: SetupClient;
  userRole?: string;
}

export function useSetupState({
  apiBaseUrl,
  capabilityToken,
  client,
  userRole,
}: UseSetupStateOptions) {
  const [state, setState] = useState<SetupStateResponse | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Non-SchoolMaster roles (teachers, etc.) never call the setup endpoint
  // because the backend returns 403. Provide a synthetic completed state
  // so the component renders MainAppShell directly without a flash.
  const isNonMaster = userRole != null && userRole !== 'SCHOOL_MASTER';

  const requestOptions = useCallback(
    (extra?: SetupRequestOptions): SetupRequestOptions => ({
      ...(capabilityToken ? { capabilityToken } : {}),
      ...(extra ?? {}),
    }),
    [capabilityToken]
  );

  const load = useCallback(async () => {
    if (isNonMaster) {
      // Teachers never configure the school — provide a synthetic
      // completed state so the shell renders immediately.
      setState({
        school: {
          id: '',
          code: '',
          name: '',
          shortName: null,
          logoUrl: null,
          address: null,
          city: null,
          country: 'TD',
          phone: null,
          email: null,
          motto: null,
          ministryCode: null,
          locale: 'fr',
          timezone: 'Africa/Ndjamena',
          currency: 'XAF',
          setupStatus: 'COMPLETED',
        },
        academicYear: null,
        termSystem: 'TRIMESTER',
        terms: [],
        classLevels: [],
        enabledModules: [],
        nextStep: 'review',
      });
      return;
    }

    if (!apiBaseUrl && !client) {
      return;
    }

    setIsLoading(true);
    setErrorKey(null);

    try {
      const nextState = client
        ? await client.getState(requestOptions())
        : await getSetupState(apiBaseUrl ?? '', requestOptions());

      setState(nextState);
    } catch (error) {
      setErrorKey(resolveSetupErrorMessageKey(error));
    } finally {
      setIsLoading(false);
    }
  }, [apiBaseUrl, client, isNonMaster, requestOptions]);

  useEffect(() => {
    const loadHandle = window.setTimeout(() => {
      void load();
    }, 0);

    return () => {
      window.clearTimeout(loadHandle);
    };
  }, [load]);

  const persist = useCallback(
    async (operation: () => Promise<SetupStateResponse>) => {
      if (!apiBaseUrl && !client) {
        setErrorKey('setup.errors.localService');
        return null;
      }

      setIsSaving(true);
      setErrorKey(null);

      try {
        const nextState = await operation();

        setState(nextState);
        return nextState;
      } catch (error) {
        setErrorKey(resolveSetupErrorMessageKey(error));
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [apiBaseUrl, client]
  );

  const saveProfile = useCallback(
    async (input: SetupSchoolProfileRequest) =>
      persist(async () =>
        client
          ? client.saveProfile(input, requestOptions())
          : saveSchoolProfile(apiBaseUrl ?? '', input, requestOptions())
      ),
    [apiBaseUrl, client, persist, requestOptions]
  );

  const saveCalendar = useCallback(
    async (input: SetupCalendarRequest) =>
      persist(async () =>
        client
          ? client.saveCalendar(input, requestOptions())
          : saveSetupCalendar(apiBaseUrl ?? '', input, requestOptions())
      ),
    [apiBaseUrl, client, persist, requestOptions]
  );

  const saveClassLevels = useCallback(
    async (input: SetupClassLevelsRequest) =>
      persist(async () =>
        client
          ? client.saveClassLevels(input, requestOptions())
          : saveSetupClassLevels(apiBaseUrl ?? '', input, requestOptions())
      ),
    [apiBaseUrl, client, persist, requestOptions]
  );

  const advanceStep = useCallback(
    async (input: AdvanceSetupStepRequest) =>
      persist(async () =>
        client
          ? client.advanceStep(input, requestOptions())
          : advanceSetupStep(apiBaseUrl ?? '', input, requestOptions())
      ),
    [apiBaseUrl, client, persist, requestOptions]
  );

  const complete = useCallback(
    async () =>
      persist(async () =>
        client
          ? client.complete(requestOptions())
          : completeSetup(apiBaseUrl ?? '', requestOptions())
      ),
    [apiBaseUrl, client, persist, requestOptions]
  );

  const updateState = useCallback((nextState: SetupStateResponse) => {
    setState(nextState);
  }, []);

  return {
    advanceStep,
    complete,
    errorKey,
    isLoading,
    isSaving,
    reload: load,
    saveCalendar,
    saveClassLevels,
    saveProfile,
    state,
    /** Lets screens inside the main shell (settings, structure) refresh the shared state. */
    updateState,
  };
}
