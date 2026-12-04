import { lazy, memo, Suspense } from "react";
import { Switch } from "@/components/ui/switch";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { GALLERY_MAX_PHOTOS } from "@/lib/galleryUpload";
import type { UpdateSetting } from "./types";

// The uploader (and its image-compression/upload code) is only needed once the section is opened.
const GalleryUploader = lazy(() => import("./GalleryUploader"));

type Props = {
  showGallery: boolean | undefined;
  isMulti: boolean;
  canEdit: boolean;
  doctorId?: string;
  updateSetting: UpdateSetting;
};

const GallerySection = ({ showGallery, isMulti, canEdit: canEditWebsite, doctorId, updateSetting }: Props) => {
  const teamLabel = (label: string) => (isMulti ? { "aria-label": label } : {});
  return (
            <AccordionItem value="gallery" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Gallery
                  <Switch {...teamLabel("Show gallery section")} checked={showGallery ?? false} onCheckedChange={(v) => updateSetting("show_gallery", v)} onClick={(e) => e.stopPropagation()} disabled={!canEditWebsite} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="pb-4">
                <p className="text-xs text-muted-foreground mb-2">Upload up to {GALLERY_MAX_PHOTOS} clinic photos (JPG, PNG or WebP, 5 MB each) with optional captions. You can select several at once.</p>
                <Suspense fallback={<div className="h-24 rounded-lg bg-secondary animate-pulse" aria-hidden="true" />}>
                  <GalleryUploader doctorId={doctorId} canEdit={canEditWebsite} />
                </Suspense>
              </AccordionContent>
            </AccordionItem>
  );
};

export default memo(GallerySection);
