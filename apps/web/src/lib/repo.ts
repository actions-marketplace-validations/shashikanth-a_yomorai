import { useParams } from 'react-router';
import type { Permission } from '@yomorai/schemas';
import { useMe, useRepo } from '../api/queries.ts';
import { permissionAtLeast } from './format.ts';

/** `owner/repo` from the route. */
export function useRepoName(): string {
  const { owner = '', repo = '' } = useParams();
  return owner + '/' + repo;
}

export interface Rights {
  loaded: boolean;
  permission: Permission;
  /** May approve reviews, decide test candidates and change settings. The server decides; this only shapes the controls. */
  maintainer: boolean;
  /** May start and cancel reviews. */
  write: boolean;
  /** Why mutating controls are disabled, for display beside them. */
  reason: string;
  /** Settings are closed to API tokens whatever their scopes. */
  settings: boolean;
}

/** What the signed-in caller may do in this repository, from `GET /api/me` and the repository detail. */
export function useRights(repository: string): Rights {
  const me = useMe();
  const repo = useRepo(repository);
  const entry = me.data?.repositories.find((r) => r.repository === repository);
  const permission: Permission = entry?.permission ?? repo.data?.permission ?? 'none';
  const min: Permission = repo.data?.minApproverPermission ?? 'admin';
  const maintainer = entry?.canApprove ?? false;
  const viaToken = me.data?.via === 'token';
  return {
    loaded: !!me.data && !!repo.data,
    permission,
    maintainer,
    write: permissionAtLeast(permission, 'write'),
    settings: maintainer && !viaToken,
    reason: maintainer ? '' : 'Needs ' + min + ' permission on ' + repository + '; you have ' + permission + '.',
  };
}
