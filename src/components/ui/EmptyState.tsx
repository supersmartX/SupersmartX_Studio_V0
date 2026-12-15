import type { ReactNode } from 'react';

interface EmptyStateProps {
  /** Icon node (carries its own size classes), shown in the token icon badge. */
  icon?: ReactNode;
  title: string;
  /** One crisp sentence — the shared empty-state copy rule. */
  description?: string;
  /** Primary/secondary actions, centered under the copy. */
  children?: ReactNode;
  headingLevel?: 2 | 3;
}

export function EmptyState({ icon, title, description, children, headingLevel = 2 }: EmptyStateProps) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <div className="sxs-empty p-10 text-center">
      {icon && (
        <span className="sxs-icon-badge mb-3" aria-hidden="true">
          {icon}
        </span>
      )}
      <div>
        <Heading className="text-base font-semibold text-text-primary">{title}</Heading>
        {description && (
          <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">{description}</p>
        )}
        {children && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">{children}</div>
        )}
      </div>
    </div>
  );
}
