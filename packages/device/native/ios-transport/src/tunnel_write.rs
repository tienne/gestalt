use std::{
    io,
    pin::Pin,
    sync::{Arc, OnceLock},
    task::{Context, Poll, ready},
};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

#[derive(Clone, Debug)]
pub(crate) struct TunnelWriteFault(Arc<OnceLock<io::Error>>);

impl TunnelWriteFault {
    pub(crate) fn failed(&self) -> bool {
        self.0.get().is_some()
    }

    fn check(&self) -> io::Result<()> {
        let Some(error) = self.0.get() else {
            return Ok(());
        };
        Err(match error.raw_os_error() {
            Some(code) => io::Error::from_raw_os_error(code),
            None => io::Error::new(error.kind(), error.to_string()),
        })
    }

    fn record(&self, error: io::Error) -> io::Error {
        let _ = self.0.set(error);
        self.check().unwrap_err()
    }
}

#[derive(Debug)]
pub(crate) struct TunnelStream<S> {
    inner: S,
    fault: TunnelWriteFault,
}

impl<S> TunnelStream<S> {
    pub(crate) fn new(inner: S) -> (Self, TunnelWriteFault) {
        let fault = TunnelWriteFault(Arc::new(OnceLock::new()));
        (
            Self {
                inner,
                fault: fault.clone(),
            },
            fault,
        )
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for TunnelStream<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for TunnelStream<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<io::Result<usize>> {
        self.fault.check()?;
        let result = ready!(Pin::new(&mut self.inner).poll_write(cx, data));
        let result = match result {
            Ok(0) if !data.is_empty() => Err(io::ErrorKind::WriteZero.into()),
            other => other,
        };
        Poll::Ready(result.map_err(|error| self.fault.record(error)))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.fault.check()?;
        let result = ready!(Pin::new(&mut self.inner).poll_flush(cx));
        Poll::Ready(result.map_err(|error| self.fault.record(error)))
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.fault.check()?;
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    #[derive(Debug)]
    struct FlushFailsOnce(bool);

    impl AsyncWrite for FlushFailsOnce {
        fn poll_write(
            self: Pin<&mut Self>,
            _: &mut Context<'_>,
            data: &[u8],
        ) -> Poll<io::Result<usize>> {
            Poll::Ready(Ok(data.len()))
        }

        fn poll_flush(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
            let failed = std::mem::replace(&mut self.0, true);
            Poll::Ready(if failed {
                Ok(())
            } else {
                Err(io::ErrorKind::BrokenPipe.into())
            })
        }

        fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }
    }

    #[tokio::test]
    async fn first_flush_error_is_preserved_for_later_writes_and_flushes() {
        let (mut tunnel, fault) = TunnelStream::new(FlushFailsOnce(false));
        tunnel.write_all(b"first").await.unwrap();
        let first = tunnel.flush().await.unwrap_err();
        assert_eq!(first.kind(), io::ErrorKind::BrokenPipe);
        assert!(fault.failed());
        for error in [
            tunnel.write_all(b"next").await.unwrap_err(),
            tunnel.flush().await.unwrap_err(),
        ] {
            assert_eq!(error.kind(), first.kind());
            assert_eq!(error.to_string(), first.to_string());
        }
    }
}
