import React from 'react';
import { BreadcrumbItem, Breadcrumbs } from './Breadcrumbs';

export interface PageHeaderProps {
  breadcrumbs?: BreadcrumbItem[];
  title: string;
  description?: string;
  primaryAction?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  badge?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  breadcrumbs,
  title,
  description,
  primaryAction,
  secondaryActions,
  badge,
}) => {
  return (
    <div className="bg-white px-6 py-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-2.5">
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center flex-wrap gap-2.5">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight truncate">
              {title}
            </h1>
            {badge}
          </div>
          {description && <p className="text-xs sm:text-sm text-slate-500 mt-1">{description}</p>}
        </div>
        {(secondaryActions || primaryAction) && (
          <div className="flex items-center flex-wrap gap-2.5 flex-shrink-0">
            {secondaryActions}
            {primaryAction}
          </div>
        )}
      </div>
    </div>
  );
};
