/** フィールド、コンストラクタ、継承、インターフェース、オーバーライド。 */
public class Objects {
    interface Shape {
        double area();

        default double twice() {
            return area() * 2 + bonus();
        }

        private double bonus() {
            return 0.5;
        }

        static double unit() {
            return 1.25;
        }
    }

    interface Named extends Shape {
        int id();

        @Override
        default double twice() {
            return Shape.super.twice() + id();
        }
    }

    static abstract class Base implements Shape {
        protected int count = 10;
        final long big;

        Base(long big) {
            this.big = big;
            // コンストラクタの途中でも、子クラスのメソッドが呼ばれる
            TestOutput.print(describe());
        }

        int describe() {
            return 1;
        }

        int callDescribe() {
            return describe() + count;
        }

        private int secret() {
            return 7;
        }

        int viaSecret() {
            return secret();
        }
    }

    static class Square extends Base implements Named {
        double side = 3;
        // 親と同じ名前のフィールドは、別のフィールドになる
        int count = 20;

        Square(double side) {
            super((long) side << 40);
            TestOutput.print(this.side);
            this.side = side;
        }

        public double area() {
            return side * side;
        }

        public int id() {
            return 4;
        }

        @Override
        int describe() {
            return count + super.describe() * 100;
        }

        int secret() {
            return 8;
        }
    }

    static class Small extends Base {
        byte b;
        short s;
        char c;
        boolean z;
        float f;
        Object reference;

        Small() {
            super(-1);
        }

        public double area() {
            return 0.25;
        }
    }

    static class Node {
        final int value;
        Node next;

        Node(int value, Node next) {
            this.value = value;
            this.next = next;
        }
    }

    static double total(Shape... shapes) {
        double sum = 0;
        for (Shape shape : shapes) sum += shape.area() + shape.twice();
        return sum;
    }

    public static void main(String[] args) {
        Square square = new Square(5);
        Base base = square;
        TestOutput.print(square.count);
        TestOutput.print(base.count);
        TestOutput.print(base.callDescribe());
        TestOutput.print(base.viaSecret());
        TestOutput.print(square.secret());
        TestOutput.print(base.big);
        TestOutput.print(Shape.unit());

        Small small = new Small();
        small.b += 200;
        small.s -= 40000;
        small.c--;
        small.z = !small.z;
        small.f = 1.5f;
        small.reference = small;
        TestOutput.print(small.b);
        TestOutput.print(small.s);
        TestOutput.print(small.c);
        TestOutput.print(small.z ? 1 : 0);
        TestOutput.print(small.f);
        TestOutput.print(small.reference == small ? 1 : 0);
        TestOutput.print(small.reference != square ? 1 : 0);
        TestOutput.print(total(square, small, square, small));

        Node list = null;
        for (int i = 0; i < 1000; i++) list = new Node(i, list);
        int sum = 0;
        for (Node node = list; node != null; node = node.next) sum = sum * 31 + node.value;
        TestOutput.print(sum);
    }
}
