import java.util.ArrayList;
import java.util.List;

public class OutOfMemory {
    static final List<byte[]> KEEP = new ArrayList<>();

    static class AtInit {
        static void main(String[] args) {}

        static {
            fill();
        }
    }

    static void fill() {
        int size = 1 << 20;
        while (true) {
            try {
                KEEP.add(new byte[size]);
            } catch (OutOfMemoryError e) {
                if (size <= 16) throw e;
                size /= 2;
            }
        }
    }

    public static void main(String[] args) {
        fill();
    }
}
