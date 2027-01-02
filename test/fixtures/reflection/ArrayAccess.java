import java.lang.reflect.Array;

/** java.lang.reflect.Arrayの、型の組み合わせと例外 */
public class ArrayAccess {
    interface Check { Object run() throws Throwable; }
    static String attempt(Check check) {
        try {
            return String.valueOf(check.run());
        } catch (Throwable e) {
            return e.toString();
        }
    }

    public static void main(String[] args) {
        Object[] arrays = {
            new boolean[] {true}, new byte[] {-1}, new char[] {'字'}, new short[] {-2}, new int[] {-3}, new long[] {1L << 40},
            new float[] {1.5f}, new double[] {2.5}, new String[] {"文字"}, new int[][] {{1}}, null, "配列ではない",
        };
        Object[] values = {false, (byte) 1, 'a', (short) 2, 3, 4L, 5f, 6d, "新しい", null};
        for (Object array : arrays) {
            System.out.println("== " + (array == null ? null : array.getClass()));
            System.out.println(attempt(() -> Array.getLength(array)));
            for (int index : new int[] {0, -1, 1}) System.out.println("  " + index + " " + attempt(() -> describe(Array.get(array, index))));
            System.out.println("  " + attempt(() -> Array.getBoolean(array, 0)) + " " + attempt(() -> Array.getByte(array, 0)) + " " + attempt(() -> (int) Array.getChar(array, 0))
                + " " + attempt(() -> Array.getShort(array, 0)) + " " + attempt(() -> Array.getInt(array, 0)) + " " + attempt(() -> Array.getLong(array, 0))
                + " " + attempt(() -> Array.getFloat(array, 0)) + " " + attempt(() -> Array.getDouble(array, 0)) + " " + attempt(() -> Array.getInt(array, 9)));
            for (Object value : values) {
                System.out.println("  " + value + " " + attempt(() -> { Array.set(array, 0, value); return describe(Array.get(array, 0)); }));
            }
            System.out.println("  " + attempt(() -> { Array.set(array, 7, "x"); return null; }) + " " + attempt(() -> { Array.set(array, 7, 1); return null; }));
            String[] set = {
                attempt(() -> { Array.setBoolean(array, 0, true); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setByte(array, 0, (byte) -7); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setChar(array, 0, 'あ'); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setShort(array, 0, (short) -8); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setInt(array, 0, 9); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setLong(array, 0, 1L << 41); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setFloat(array, 0, 0.1f); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setDouble(array, 0, 0.1); return describe(Array.get(array, 0)); }),
                attempt(() -> { Array.setInt(array, 5, 9); return null; }),
            };
            for (String each : set) System.out.println("  " + each);
        }
        int[][][] deep = (int[][][]) Array.newInstance(int[].class, 2, 3);
        System.out.println(deep.length + " " + deep[1].length + " " + deep[1][2]);
        System.out.println(attempt(() -> Array.newInstance(int.class, 2, -1)) + " " + attempt(() -> Array.newInstance(void.class, 1, 1)) + " " + attempt(() -> Array.newInstance(int.class, new int[0]))
            + " " + attempt(() -> Array.newInstance(int.class, -1)) + " " + attempt(() -> Array.newInstance(null, 1, 1)) + " " + attempt(() -> Array.newInstance(int.class, new int[256]))
            + " " + attempt(() -> Array.newInstance(int.class, (int[]) null)) + " " + attempt(() -> Array.newInstance(void.class, 1)));
    }

    static String describe(Object value) {
        return value == null ? "null" : value instanceof int[] ? "int[]" : value.getClass().getSimpleName() + " " + value;
    }
}
