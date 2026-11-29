/**
 * Components that every catalog page can use without an import.
 * Tabs and TabItem are here too, because nearly every recipe has language
 * tabs (use groupId="lang" so the choice follows the reader between pages).
 */
import MDXComponents from '@theme-original/MDXComponents';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';
import ComponentPreview, {ScreenshotPreview} from '@site/src/components/catalog/ComponentPreview';
import HostedPreview from '@site/src/components/catalog/HostedPreview';
import PatternPreview, {PatternInstall} from '@site/src/components/catalog/PatternPreview';
import PropsTable from '@site/src/components/catalog/PropsTable';
import {RecipeSetup, RecipeCode, RecipeOutput, RecipeSteps} from '@site/src/components/catalog/Recipe';
import {StarterEnv, StarterFiles} from '@site/src/components/catalog/Starter';
import {AppEnv, AppRun, AppCode} from '@site/src/components/catalog/App';
import CatalogGrid from '@site/src/components/catalog/CatalogGrid';
import {
  StandardsTable,
  FeatureCoverage,
  PackageTable,
  CoverageMatrix,
  CatalogStats,
} from '@site/src/components/catalog/Coverage';

export default {
  ...MDXComponents,
  Tabs,
  TabItem,
  ComponentPreview,
  ScreenshotPreview,
  HostedPreview,
  PatternPreview,
  PatternInstall,
  RecipeSetup,
  RecipeCode,
  RecipeOutput,
  RecipeSteps,
  StarterEnv,
  StarterFiles,
  AppEnv,
  AppRun,
  AppCode,
  PropsTable,
  CatalogGrid,
  StandardsTable,
  FeatureCoverage,
  PackageTable,
  CoverageMatrix,
  CatalogStats,
};
