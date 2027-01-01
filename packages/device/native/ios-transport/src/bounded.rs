use std::{
    io,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    task::{Context, Poll},
};

use idevice::ReadWrite;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

use crate::protocol::MAX_FRAME;

#[derive(Clone, Debug)]
pub struct ReadBudget(Arc<AtomicUsize>);

impl ReadBudget {
    pub fn reset(&self) {
        self.0.store(MAX_FRAME, Ordering::Relaxed);
    }

    pub fn exhausted(&self) -> bool {
        self.0.load(Ordering::Relaxed) == 0
    }
}

#[derive(Debug)]
pub struct BoundedStream {
    inner: Box<dyn ReadWrite>,
    budget: ReadBudget,
}

impl BoundedStream {
    pub fn new(inner: impl ReadWrite + 'static) -> (Self, ReadBudget) {
        let budget = ReadBudget(Arc::new(AtomicUsize::new(MAX_FRAME)));
        (
            Self {
                inner: Box::new(inner),
                budget: budget.clone(),
            },
            budget,
        )
    }
}

impl AsyncRead for BoundedStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let length = self.budget.0.load(Ordering::Relaxed).min(buf.remaining());
        if buf.remaining() == 0 {
            return Poll::Ready(Ok(()));
        }
        if length == 0 {
            return Poll::Ready(Err(io::ErrorKind::InvalidData.into()));
        }
        let mut limited = ReadBuf::new(buf.initialize_unfilled_to(length));
        std::task::ready!(Pin::new(&mut self.inner).poll_read(cx, &mut limited))?;
        let filled = limited.filled().len();
        self.budget.0.fetch_sub(filled, Ordering::Relaxed);
        buf.advance(filled);
        Poll::Ready(Ok(()))
    }
}

impl AsyncWrite for BoundedStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, data)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn limits_reads_before_the_device_message_is_parsed() {
        let (stream, mut peer) = tokio::io::duplex(16);
        peer.write_all(b"abcd").await.unwrap();
        let (mut stream, budget) = BoundedStream::new(stream);
        budget.0.store(3, Ordering::Relaxed);
        let mut bytes = [0; 4];
        assert_eq!(stream.read(&mut bytes).await.unwrap(), 3);
        assert!(stream.read(&mut bytes).await.is_err());
        budget.reset();
        assert_eq!(stream.read(&mut bytes).await.unwrap(), 1);
        assert_eq!(bytes[0], b'd');
    }
}
