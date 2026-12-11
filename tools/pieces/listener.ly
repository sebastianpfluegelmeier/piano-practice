%% Prints every note as LilyPond engraves it (spelling, staff, voice, time, ties, fingering).
#(define pp-ids '())
#(define (pp-id obj)
   (let ((e (assq obj pp-ids)))
     (if e (cdr e)
         (let ((n (length pp-ids))) (set! pp-ids (acons obj n pp-ids)) n))))
#(define (pp-has-class ev cls) (memq cls (ly:event-property ev 'class)))
#(define (pp-moment m) (ly:moment-main m))
#(define (pp-any f l) (cond ((null? l) #f) ((f (car l)) #t) (else (pp-any f (cdr l)))))
#(define (pp-digits l) (cond ((null? l) '())
                             ((pp-has-class (car l) 'fingering-event) (cons (ly:event-property (car l) 'digit 0) (pp-digits (cdr l))))
                             (else (pp-digits (cdr l)))))
\layout {
  \context {
    \Voice
    \consists
    #(lambda (context)
       (let ((tied-now #f))
         (make-engraver
          (listeners
           ((tie-event engraver event)
            (let ((ctx (ly:translator-context engraver)))
              (format #t "T ~a ~a\n" (pp-id ctx) (pp-moment (ly:context-current-moment ctx)))))
           ((fingering-event engraver event)
            (let ((ctx (ly:translator-context engraver)))
              (format #t "F ~a ~a ~a\n" (pp-id ctx) (pp-moment (ly:context-current-moment ctx)) (ly:event-property event 'digit 0))))
           ((note-event engraver event)
            (let* ((ctx (ly:translator-context engraver))
                   (now (ly:context-current-moment ctx))
                   (staff (ly:context-find ctx 'Staff))
                   (p (ly:event-property event 'pitch))
                   (d (ly:event-property event 'duration))
                   (arts (ly:event-property event 'articulations '()))
                   (tie (pp-any (lambda (a) (pp-has-class a 'tie-event)) arts))
                   (fing (pp-digits arts))
                   (mp (ly:context-property ctx 'measurePosition))
                   (bar (ly:context-property ctx 'currentBarNumber))
                   (ts (ly:context-property ctx 'timeSignatureFraction))
                   (clef (ly:context-property staff 'clefGlyph)))
              (if (and (equal? (ly:moment-grace now) 0) (ly:pitch? p))
                  (format #t "N ~a ~a ~a ~a ~a ~a ~a ~a ~a ~a ~a ~a ~a\n"
                          (pp-id staff) (pp-id ctx) (pp-moment now) (ly:pitch-notename p) (ly:pitch-alteration p) (ly:pitch-octave p)
                          (ly:moment-main (ly:duration-length d)) (if tie 1 0) (if (pair? fing) (car fing) 0)
                          bar (ly:moment-main mp) (if (pair? ts) (format #f "~a/~a" (car ts) (cdr ts)) "4/4") clef))))
           ((key-change-event engraver event)
            (let* ((ctx (ly:translator-context engraver))
                   (t (ly:event-property event 'tonic #f))
                   (alist (ly:event-property event 'pitch-alist '())))
              (if (ly:pitch? t)
                  (format #t "K ~a ~a ~a ~a ~a\n" (pp-id (ly:context-find ctx 'Staff)) (pp-moment (ly:context-current-moment ctx))
                          (ly:pitch-notename t) (ly:pitch-alteration t)
                          (apply + (map (lambda (x) (* 2 (cdr x))) alist))))))))))
  }
}
