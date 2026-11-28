/**
 * Swizzled (ejected) from @docusaurus/theme-classic 3.10 DocItem/Content.
 * Two additions: the catalog entry header under the title, and the generated
 * "Related" list after the body. Both read the page's front matter, so no
 * page has to include them.
 */
import React from 'react';
import clsx from 'clsx';
import {ThemeClassNames} from '@docusaurus/theme-common';
import {useDoc} from '@docusaurus/plugin-content-docs/client';
import Heading from '@theme/Heading';
import MDXContent from '@theme/MDXContent';
import EntryHeader from '@site/src/components/catalog/EntryHeader';
import {Related} from '@site/src/components/catalog/Coverage';

function useSyntheticTitle() {
  const {metadata, frontMatter, contentTitle} = useDoc();
  const shouldRender = !frontMatter.hide_title && typeof contentTitle === 'undefined';
  if (!shouldRender) {
    return null;
  }
  return metadata.title;
}

export default function DocItemContent({children}) {
  const syntheticTitle = useSyntheticTitle();
  const {metadata, frontMatter} = useDoc();
  const isEntry = Boolean(frontMatter.catalog);
  return (
    <div className={clsx(ThemeClassNames.docs.docMarkdown, 'markdown')}>
      {syntheticTitle && (
        <header>
          <Heading as="h1">{syntheticTitle}</Heading>
        </header>
      )}
      {isEntry && <EntryHeader />}
      <MDXContent>{children}</MDXContent>
      {isEntry && frontMatter.catalog.related !== false && <Related id={metadata.permalink} />}
    </div>
  );
}
