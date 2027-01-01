use std::{
    alloc::{GlobalAlloc, Layout, System},
    ptr,
    sync::atomic::{AtomicUsize, Ordering},
};

pub struct LimitedHeap {
    remaining: AtomicUsize,
}

impl LimitedHeap {
    pub const fn new(limit: usize) -> Self {
        Self {
            remaining: AtomicUsize::new(limit),
        }
    }

    fn reserve(&self, bytes: usize) -> bool {
        self.remaining
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                left.checked_sub(bytes)
            })
            .is_ok()
    }

    fn release(&self, bytes: usize) {
        self.remaining.fetch_add(bytes, Ordering::Relaxed);
    }
}

// 포인터와 Layout은 System이 관리한다. 제한기는 살아 있는 할당 크기만 예약하고 반환한다.
unsafe impl GlobalAlloc for LimitedHeap {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if !self.reserve(layout.size()) {
            return ptr::null_mut();
        }
        let allocated = unsafe { System.alloc(layout) };
        if allocated.is_null() {
            self.release(layout.size());
        }
        allocated
    }

    unsafe fn dealloc(&self, allocated: *mut u8, layout: Layout) {
        unsafe { System.dealloc(allocated, layout) };
        self.release(layout.size());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejected_reservations_leave_the_heap_budget_unchanged() {
        let heap = LimitedHeap::new(16);
        assert!(!heap.reserve(17));
        assert!(heap.reserve(12));
        assert!(!heap.reserve(5));
        assert!(heap.reserve(4));
        assert!(!heap.reserve(1));
        heap.release(12);
        assert!(heap.reserve(12));
    }
}
