import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderScreen, noop } from './harness';
import { AppShell, ADMIN_NAV } from '@/components/app/AppShell';

/**
 * §6 — the two layouts.
 *
 * jsdom does not evaluate media queries or compute layout, so this suite
 * verifies the two things it honestly can: that both navigations are present in
 * the markup (a mobile user is never left without navigation), and that the
 * stylesheet actually carries the rules that swap them at the breakpoint.
 * Visual confirmation at 390×844 needs a real browser and belongs to Phase 3,
 * which is where Playwright arrives.
 */
const css = readFileSync(path.resolve(__dirname, '../../styles/globals.css'), 'utf8');

describe('app shell renders both layouts', () => {
  it('renders a desktop sidebar and a mobile bottom nav', () => {
    const { container } = renderScreen(
      <AppShell title="Dashboard" currentPath="/dashboard" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );
    expect(container.querySelector('.shell__sidebar')).toBeTruthy();
    expect(container.querySelector('.shell__bottomnav')).toBeTruthy();
  });

  it('marks the current page in both navigations', () => {
    const { container } = renderScreen(
      <AppShell title="Planner" currentPath="/planner" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );
    const sidebar = container.querySelector('.shell__sidebar') as HTMLElement;
    const bottom = container.querySelector('.shell__bottomnav') as HTMLElement;
    expect(within(sidebar).getByRole('link', { name: 'Planner' })).toHaveAttribute('aria-current', 'page');
    expect(within(bottom).getByRole('link', { name: 'Planner' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the bottom nav to five destinations for thumb reach', () => {
    const { container } = renderScreen(
      <AppShell title="Dashboard" currentPath="/dashboard" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );
    const bottom = container.querySelector('.shell__bottomnav') as HTMLElement;
    expect(within(bottom).getAllByRole('link')).toHaveLength(5);
  });

  it('uses the admin navigation when given it', () => {
    const { container } = renderScreen(
      <AppShell title="Admin" nav={ADMIN_NAV} currentPath="/admin/users" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );
    const sidebar = container.querySelector('.shell__sidebar') as HTMLElement;
    expect(within(sidebar).getByRole('link', { name: 'Manage Users' })).toHaveAttribute('aria-current', 'page');
  });

  it('exposes a skip link target for keyboard users', () => {
    renderScreen(
      <AppShell title="Dashboard" currentPath="/dashboard" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  });
});

describe('stylesheet carries the breakpoint rules', () => {
  it('hides the sidebar and shows the bottom nav below 900px', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 900px)'));
    expect(mobileBlock).toMatch(/\.shell__sidebar\s*\{\s*display:\s*none/);
    expect(mobileBlock).toMatch(/\.shell__bottomnav\s*\{[^}]*display:\s*flex/);
  });

  it('collapses every multi-column grid to a single column on mobile', () => {
    expect(css).toMatch(
      /@media \(max-width: 900px\) \{\s*\.grid--2, \.grid--3, \.grid--4, \.grid--sidebar-right \{ grid-template-columns: minmax\(0, 1fr\); \}/,
    );
  });

  it('gives the mobile bottom nav a 48px touch target', () => {
    expect(css).toMatch(/\.bottomnav__item\s*\{[^}]*min-height:\s*48px/);
  });

  it('turns modals into bottom sheets on mobile rather than shrinking them', () => {
    const mobileModal = css.slice(css.indexOf('@media (max-width: 900px)', css.indexOf('.modal__panel')));
    expect(mobileModal).toMatch(/\.modal__backdrop\s*\{[^}]*align-items:\s*flex-end/);
  });

  it('uses the design system tokens rather than literal colours', () => {
    // Any hex literal in the app stylesheet would mean a token was bypassed.
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const hexLiterals = withoutComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexLiterals).toEqual([]);
  });

  it('respects prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  it('loads the design system token files rather than redefining them', () => {
    for (const token of ['colors', 'typography', 'spacing', 'elevation', 'motion', 'fonts', 'base']) {
      expect(css).toContain(`@import './tokens/${token}.css'`);
    }
  });
});
