import React from 'react';
import type { Metadata } from 'next';
import '@/styles/globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Orbit — Plan. Focus. Grow.',
  description:
    'An AI-assisted planning, routine and wellness accountability platform for college students.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* Lets keyboard users jump the sidebar, which is 9 links deep. */}
        <a
          href="#main-content"
          className="sr-only"
          style={{ position: 'absolute', top: 8, left: 8, zIndex: 999 }}
        >
          Skip to main content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
