import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'spaces' },
  {
    path: 'login',
    loadComponent: () => import('./features/auth/auth-page').then((m) => m.AuthPage),
    data: { mode: 'login' },
  },
  {
    path: 'register',
    loadComponent: () => import('./features/auth/auth-page').then((m) => m.AuthPage),
    data: { mode: 'register' },
  },
  {
    path: 'spaces',
    canActivate: [authGuard],
    loadComponent: () => import('./features/spaces/spaces-page').then((m) => m.SpacesPage),
  },
  {
    path: 'spaces/:spaceId',
    canActivate: [authGuard],
    loadComponent: () => import('./features/spaces/space-shell').then((m) => m.SpaceShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dishes' },
      {
        path: 'dishes',
        loadComponent: () => import('./features/spaces/dishes-page').then((m) => m.DishesPage),
      },
      {
        path: 'ingredients',
        loadComponent: () => import('./features/spaces/ingredients-page').then((m) => m.IngredientsPage),
      },
      {
        path: 'wheel',
        loadComponent: () => import('./features/spaces/wheel-page').then((m) => m.WheelPage),
      },
      {
        path: 'votes',
        loadComponent: () => import('./features/spaces/votes-page').then((m) => m.VotesPage),
      },
      {
        path: 'votes/:voteId',
        loadComponent: () => import('./features/spaces/vote-detail-page').then((m) => m.VoteDetailPage),
      },
      {
        path: 'history',
        loadComponent: () => import('./features/spaces/history-page').then((m) => m.HistoryPage),
      },
      {
        path: 'members',
        loadComponent: () => import('./features/spaces/members-page').then((m) => m.MembersPage),
      },
    ],
  },
  {
    path: 'profile',
    canActivate: [authGuard],
    loadComponent: () => import('./features/profile/profile-page').then((m) => m.ProfilePage),
  },
  {
    path: 'trash',
    canActivate: [authGuard],
    loadComponent: () => import('./features/profile/trash-page').then((m) => m.TrashPage),
  },
  {
    path: 'messages',
    canActivate: [authGuard],
    loadComponent: () => import('./features/messages/messages-page').then((m) => m.MessagesPage),
  },
  {
    path: 'admin',
    canActivate: [authGuard],
    loadComponent: () => import('./features/admin/admin-page').then((m) => m.AdminPage),
  },
  { path: '**', redirectTo: 'spaces' },
];
