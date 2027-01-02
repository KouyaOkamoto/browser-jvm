import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.CharBuffer;
import java.nio.IntBuffer;
import java.nio.LongBuffer;
import java.util.Arrays;

/** ByteBuffer。要素の大きさと合わない読み書きと、Javaのオブジェクトの外のメモリを使う */
public class Buffers {
    static void numbers(ByteBuffer buffer, ByteOrder order) {
        buffer.clear().order(order);
        buffer.put((byte) 1).putShort((short) -2).putInt(0x12345678).putLong(0x1122334455667788L);
        buffer.putChar('あ').putFloat(1.5f).putDouble(-Math.PI);
        buffer.flip();
        byte[] bytes = new byte[buffer.limit()];
        buffer.get(0, bytes);
        TestOutput.print(Arrays.toString(bytes));
        TestOutput.print(buffer.get() + " " + buffer.getShort() + " " + buffer.getInt() + " " + buffer.getLong());
        TestOutput.print(buffer.getChar() + " " + buffer.getFloat() + " " + buffer.getDouble() + " " + buffer.remaining());
    }

    static void views(ByteBuffer buffer, ByteOrder order) {
        buffer.clear().order(order);
        IntBuffer ints = buffer.asIntBuffer();
        ints.put(new int[] {1, -2, 3, Integer.MIN_VALUE, 5, 6, 7, 8});
        LongBuffer longs = buffer.asLongBuffer();
        TestOutput.print(longs.get(0) + " " + longs.get(1));
        long[] copied = new long[4];
        longs.get(0, copied);
        TestOutput.print(Arrays.toString(copied));
        CharBuffer chars = buffer.asCharBuffer();
        chars.put("日本語の長めの文字列です。").flip();
        TestOutput.print(chars.toString());
    }

    public static void main(String[] args) {
        for (ByteBuffer buffer : new ByteBuffer[] {ByteBuffer.allocate(64), ByteBuffer.allocateDirect(64)}) {
            TestOutput.print(buffer.toString());
            for (int i = 0; i < buffer.capacity(); i++) if (buffer.get(i) != 0) TestOutput.print("0でない");
            for (ByteOrder order : new ByteOrder[] {ByteOrder.BIG_ENDIAN, ByteOrder.LITTLE_ENDIAN}) {
                numbers(buffer, order);
                views(buffer, order);
            }
            ByteBuffer copy = ByteBuffer.allocateDirect(64);
            copy.put(buffer.clear()).flip();
            TestOutput.print(copy.equals(buffer.clear()) + " " + copy.slice(3, 20).compareTo(buffer.slice(3, 21)));
            try {
                buffer.getLong(60);
            } catch (IndexOutOfBoundsException e) {
                TestOutput.print(e.toString());
            }
        }
    }
}
