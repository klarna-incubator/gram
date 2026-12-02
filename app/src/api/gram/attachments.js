import { api } from "./api";
import { getAuthToken } from "./util/authToken";
import { BASE_URL } from "./api";

const tag = (modelId) => ({ type: "Attachments", id: modelId });

const attachmentsApi = api.injectEndpoints({
  endpoints: (build) => ({
    listAttachments: build.query({
      query: ({ modelId, includeDeleted }) => ({
        url: `/models/${modelId}/attachments`,
        params: includeDeleted ? { includeDeleted: "true" } : undefined,
      }),
      transformResponse: (response) => response.attachments,
      providesTags: (result, error, { modelId }) => [tag(modelId)],
    }),
    // One file per request; the server accepts a single "file" part.
    uploadAttachment: build.mutation({
      query: ({ modelId, file, title }) => {
        const body = new FormData();
        if (title) body.append("title", title);
        body.append("file", file, file.name);
        return {
          url: `/models/${modelId}/attachments`,
          method: "POST",
          body,
        };
      },
      // { attachment, outcome }: outcome is "created", "existing" (an identical
      // document was already attached) or "restored" (it had been removed).
      transformResponse: (response) => response,
      invalidatesTags: (result, error, { modelId }) => [tag(modelId)],
    }),
    // Edits overwrite in place: a new title, a replacement file, or both.
    updateAttachment: build.mutation({
      query: ({ modelId, attachmentId, title, file }) => {
        if (file) {
          const body = new FormData();
          if (title !== undefined) body.append("title", title);
          body.append("file", file, file.name);
          return {
            url: `/models/${modelId}/attachments/${attachmentId}`,
            method: "PATCH",
            body,
          };
        }
        return {
          url: `/models/${modelId}/attachments/${attachmentId}`,
          method: "PATCH",
          body: { title },
        };
      },
      transformResponse: (response) => response.attachment,
      invalidatesTags: (result, error, { modelId }) => [tag(modelId)],
    }),
    removeAttachment: build.mutation({
      query: ({ modelId, attachmentId }) => ({
        url: `/models/${modelId}/attachments/${attachmentId}`,
        method: "DELETE",
      }),
      invalidatesTags: (result, error, { modelId }) => [tag(modelId)],
    }),
    restoreAttachment: build.mutation({
      query: ({ modelId, attachmentId }) => ({
        url: `/models/${modelId}/attachments/${attachmentId}/restore`,
        method: "POST",
      }),
      transformResponse: (response) => response.attachment,
      invalidatesTags: (result, error, { modelId }) => [tag(modelId)],
    }),
  }),
});

export const {
  useListAttachmentsQuery,
  useUploadAttachmentMutation,
  useUpdateAttachmentMutation,
  useRemoveAttachmentMutation,
  useRestoreAttachmentMutation,
} = attachmentsApi;

async function fetchContent({ modelId, attachmentId }) {
  const token = getAuthToken();
  const res = await fetch(
    `${BASE_URL}/api/v1/models/${modelId}/attachments/${attachmentId}/content`,
    { headers: token ? { authorization: `bearer ${token}` } : {} }
  );
  if (!res.ok) {
    throw new Error(`Could not load the document (${res.status})`);
  }
  return res;
}

/**
 * Fetch an attachment's content as text through the authenticated API, for
 * the read-only viewer. The text is untrusted and must be sanitized before it
 * is rendered.
 */
export async function fetchAttachmentText({ modelId, attachmentId }) {
  return (await fetchContent({ modelId, attachmentId })).text();
}

/**
 * Download an attachment through the authenticated API and save it via a
 * temporary object URL. The bytes are never rendered inline.
 */
export async function downloadAttachment({ modelId, attachmentId, filename }) {
  const res = await fetchContent({ modelId, attachmentId });
  const url = URL.createObjectURL(await res.blob());
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
