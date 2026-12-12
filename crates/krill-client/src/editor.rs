//! Typed calls for document opening and editor search.

use krill_protocol::api::Empty;
use krill_protocol::editor::{
    DOC_OPEN, DocDiskStatus, DocOpenResult, DocPathParams, SEARCH_CANCEL, SEARCH_FILES,
    SEARCH_TEXT, SearchCancelParams, SearchFilesParams, SearchFilesResult, SearchStarted,
    SearchTextParams,
};
use krill_protocol::errors::{FS_BINARY, FS_TOO_LARGE};

use crate::{Client, ClientError};

impl Client {
    /// Lists files or returns ranked candidates when `params.query` is present.
    ///
    /// A newer ranked request on this connection supersedes older pending work.
    /// A result without a status indicates that ranked mode was not applied.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call`], including RPC rejection.
    pub fn search_files(
        &self,
        params: &SearchFilesParams,
    ) -> Result<SearchFilesResult, ClientError> {
        self.call(SEARCH_FILES, params)
    }

    /// Starts a text search that emits batches on an existing event subscription.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call`], including invalid queries.
    pub fn search_text(&self, params: &SearchTextParams) -> Result<SearchStarted, ClientError> {
        self.call(SEARCH_TEXT, params)
    }

    /// Cancels a text search started on this connection.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call`], including an unknown search ID.
    pub fn cancel_text_search(&self, id: u64) -> Result<(), ClientError> {
        let _: Empty = self.call(SEARCH_CANCEL, &SearchCancelParams { id })?;
        Ok(())
    }

    /// Opens or resynchronizes a document buffer.
    ///
    /// An existing buffer can carry a disk status alongside its preserved text.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call`]. For a file that cannot be opened
    /// as text, [`ClientError::document_disk_status`] extracts its classification.
    pub fn open_document(&self, params: &DocPathParams) -> Result<DocOpenResult, ClientError> {
        self.call(DOC_OPEN, params)
    }
}

impl ClientError {
    /// Extracts the classification of a document that could not be loaded as text.
    ///
    /// Size information is unavailable on older servers and for editing-limit errors.
    pub fn document_disk_status(&self) -> Option<DocDiskStatus> {
        let Self::Rpc(error) = self else {
            return None;
        };
        match error.message.as_str() {
            FS_BINARY => Some(DocDiskStatus::Binary),
            FS_TOO_LARGE => {
                let data = error.data.as_ref()?;
                Some(DocDiskStatus::TooLarge {
                    size_bytes: data.get("size_bytes")?.as_u64()?,
                    limit_bytes: data.get("limit_bytes")?.as_u64()?,
                })
            }
            _ => None,
        }
    }
}
